package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"
)

// jpegBytes is the start of a JPEG, which is all the kind check reads; the rest is padding.
func jpegBytes(n int) []byte {
	b := make([]byte, n)
	copy(b, []byte{0xFF, 0xD8, 0xFF, 0xE0})
	return b
}

func pngBytes(n int) []byte {
	b := make([]byte, n)
	copy(b, "\x89PNG\r\n\x1a\n")
	return b
}

func mp4Bytes(n int) []byte {
	b := make([]byte, n)
	copy(b[4:], "ftypisom")
	return b
}

// setAge makes a file look as old as d.
func setAge(t *testing.T, p string, d time.Duration) {
	t.Helper()
	when := time.Now().Add(-d)
	if err := os.Chtimes(p, when, when); err != nil {
		t.Fatal(err)
	}
}

func getMedia(t *testing.T, h http.Handler, target string) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, target, nil))
	return rec
}

func listPage(t *testing.T, svc *Service, query string) (mediaPage, *httptest.ResponseRecorder) {
	t.Helper()
	rec := getMedia(t, mediaList(svc), "/media?"+query)
	var page mediaPage
	if rec.Code == http.StatusOK {
		if err := json.Unmarshal(rec.Body.Bytes(), &page); err != nil {
			t.Fatalf("the listing is not JSON: %v", err)
		}
	}
	return page, rec
}

func paths(items []mediaItem) []string {
	var out []string
	for _, it := range items {
		out = append(out, it.Path)
	}
	return out
}

func TestMediaSwitchOffRefusesListAndFile(t *testing.T) {
	svc, a, _, _ := newTestService(t, FolderOptions{})
	writeFile(t, filepath.Join(a, "pic.jpg"), string(jpegBytes(64)))
	setAge(t, filepath.Join(a, "pic.jpg"), time.Hour)
	if rec := getMedia(t, mediaList(svc), "/media?folder=a"); rec.Code != http.StatusForbidden {
		t.Fatalf("list with the switch off: %d", rec.Code)
	}
	if rec := getMedia(t, mediaFile(svc), "/media/file?path=a/pic.jpg"); rec.Code != http.StatusForbidden {
		t.Fatalf("file with the switch off: %d", rec.Code)
	}
}

func TestMediaListsPicturesAndVideosOnly(t *testing.T) {
	svc, a, _, _ := newTestService(t, FolderOptions{SendMedia: true})
	for _, name := range []string{"pic.jpg", "clip.mp4", "notes.txt", "sub/shot.PNG", "sub/deep/x.webm"} {
		p := filepath.Join(a, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		writeFile(t, p, "data")
		setAge(t, p, time.Hour)
	}
	page, rec := listPage(t, svc, "folder=a")
	if rec.Code != http.StatusOK {
		t.Fatalf("list: %d %s", rec.Code, rec.Body.String())
	}
	got := paths(page.Items)
	sort.Strings(got) // the order is by time; these were made in a moment, so the check is on the set
	want := "a/clip.mp4 a/pic.jpg a/sub/deep/x.webm a/sub/shot.PNG"
	if strings.Join(got, " ") != want {
		t.Fatalf("listed %q, want %q (notes.txt is not a picture or video)", got, want)
	}
	if page.More || page.Next == "" || page.Items[0].Size != 4 {
		t.Fatalf("page: more=%v next=%q size=%d", page.More, page.Next, page.Items[0].Size)
	}
}

// A file changed less than 30 seconds ago may still be written: it is left out until it has settled.
func TestMediaLeavesOutFilesStillBeingWritten(t *testing.T) {
	svc, a, _, _ := newTestService(t, FolderOptions{SendMedia: true})
	writeFile(t, filepath.Join(a, "new.jpg"), string(jpegBytes(64))) // mtime is now
	page, _ := listPage(t, svc, "folder=a")
	if len(page.Items) != 0 {
		t.Fatalf("a file written now is listed: %v", paths(page.Items))
	}
	if rec := getMedia(t, mediaFile(svc), "/media/file?path=a/new.jpg"); rec.Code != http.StatusConflict {
		t.Fatalf("a file written now is sent: %d", rec.Code)
	}
	setAge(t, filepath.Join(a, "new.jpg"), time.Minute)
	page, _ = listPage(t, svc, "folder=a")
	if len(page.Items) != 1 {
		t.Fatalf("a settled file is not listed: %v", paths(page.Items))
	}
}

// A caller that goes on with the cursor sees the files that came since, and each file once.
func TestMediaCursorPagesAndSeesLaterFiles(t *testing.T) {
	svc, a, _, _ := newTestService(t, FolderOptions{SendMedia: true})
	for i, name := range []string{"one.jpg", "two.jpg", "three.jpg"} {
		p := filepath.Join(a, name)
		writeFile(t, p, string(jpegBytes(64)))
		setAge(t, p, time.Duration(10-i)*time.Hour) // one is the oldest
	}
	page, _ := listPage(t, svc, "folder=a&limit=2")
	if got := strings.Join(paths(page.Items), " "); got != "a/one.jpg a/two.jpg" {
		t.Fatalf("first page: %q", got)
	}
	if !page.More {
		t.Fatal("the first page says no more, but three.jpg follows")
	}
	page, _ = listPage(t, svc, "folder=a&limit=2&after="+url.QueryEscape(page.Next))
	if got := strings.Join(paths(page.Items), " "); got != "a/three.jpg" || page.More {
		t.Fatalf("second page: %q more=%v", got, page.More)
	}
	cursor := page.Next

	// a new file is written later than all the others: it comes after the cursor
	fresh := filepath.Join(a, "four.jpg")
	writeFile(t, fresh, string(jpegBytes(64)))
	setAge(t, fresh, time.Minute)
	page, _ = listPage(t, svc, "folder=a&after="+url.QueryEscape(cursor))
	if got := strings.Join(paths(page.Items), " "); got != "a/four.jpg" {
		t.Fatalf("after a new file: %q", got)
	}
	page, _ = listPage(t, svc, "folder=a&after="+url.QueryEscape(page.Next))
	if len(page.Items) != 0 || page.Next == "" {
		t.Fatalf("at the end: items=%d next=%q", len(page.Items), page.Next)
	}
}

// A file left out for being fresh is taken once it has settled, even if a later-written file came before it.
func TestMediaFreshFileIsNotSkippedAfterCursorPasses(t *testing.T) {
	svc, a, _, _ := newTestService(t, FolderOptions{SendMedia: true})
	old := filepath.Join(a, "old.jpg")
	writeFile(t, old, string(jpegBytes(64)))
	setAge(t, old, 2*time.Hour)
	page, _ := listPage(t, svc, "folder=a") // the cursor is now at old.jpg
	cursor := page.Next
	fresh := filepath.Join(a, "fresh.jpg")
	writeFile(t, fresh, string(jpegBytes(64))) // written just now: left out
	page, _ = listPage(t, svc, "folder=a&after="+url.QueryEscape(cursor))
	if len(page.Items) != 0 {
		t.Fatalf("fresh file listed early: %v", paths(page.Items))
	}
	setAge(t, fresh, time.Minute)
	page, _ = listPage(t, svc, "folder=a&after="+url.QueryEscape(cursor))
	if got := strings.Join(paths(page.Items), " "); got != "a/fresh.jpg" {
		t.Fatalf("settled file after the cursor: %q", got)
	}
}

func TestMediaListingBadParameters(t *testing.T) {
	svc, a, _, _ := newTestService(t, FolderOptions{SendMedia: true})
	writeFile(t, filepath.Join(a, "p.jpg"), string(jpegBytes(64)))
	setAge(t, filepath.Join(a, "p.jpg"), time.Hour)
	cases := map[string]int{
		"folder=nope":              http.StatusNotFound,
		"":                         http.StatusNotFound,
		"folder=a&limit=0":         http.StatusBadRequest,
		"folder=a&limit=201":       http.StatusBadRequest,
		"folder=a&limit=x":         http.StatusBadRequest,
		"folder=a&after=garbage":   http.StatusBadRequest,
		"folder=a&after=12x+a.jpg": http.StatusBadRequest,
		"folder=a&after=" + strings.Repeat("1", 3000): http.StatusBadRequest,
	}
	for q, want := range cases {
		if _, rec := listPage(t, svc, q); rec.Code != want {
			t.Errorf("?%s: %d, want %d", q, rec.Code, want)
		}
	}
	rec := httptest.NewRecorder()
	mediaList(svc).ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/media?folder=a", nil))
	if rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("POST: %d", rec.Code)
	}
}

func TestMediaLeavesOutTrashHiddenGitAndLinks(t *testing.T) {
	svc, a, _, _ := newTestService(t, FolderOptions{SendMedia: true})
	for _, name := range []string{".dezent-trash/gone.jpg", ".hidden.jpg", ".git/obj.jpg", "keep.jpg"} {
		p := filepath.Join(a, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		writeFile(t, p, string(jpegBytes(64)))
		setAge(t, p, time.Hour)
	}
	page, _ := listPage(t, svc, "folder=a")
	if got := strings.Join(paths(page.Items), " "); got != "a/keep.jpg" {
		t.Fatalf("listed %q", got)
	}
	for _, p := range []string{"a/.dezent-trash/gone.jpg", "a/.hidden.jpg", "a/.git/obj.jpg"} {
		if rec := getMedia(t, mediaFile(svc), "/media/file?path="+url.QueryEscape(p)); rec.Code != http.StatusNotFound {
			t.Errorf("%s: %d, want 404", p, rec.Code)
		}
	}
}

func TestMediaFileLinksAreNeverFollowed(t *testing.T) {
	svc, a, _, _ := newTestService(t, FolderOptions{SendMedia: true})
	target := filepath.Join(a, "pic.jpg")
	writeFile(t, target, string(jpegBytes(64)))
	setAge(t, target, time.Hour)
	if err := os.Symlink(target, filepath.Join(a, "link.jpg")); err != nil {
		t.Skipf("no symbolic links here: %v", err)
	}
	if err := os.Symlink(a, filepath.Join(a, "loop")); err != nil {
		t.Skip(err)
	}
	for _, p := range []string{"a/link.jpg", "a/loop/pic.jpg"} {
		if rec := getMedia(t, mediaFile(svc), "/media/file?path="+p); rec.Code != http.StatusNotFound {
			t.Errorf("%s: %d, want 404", p, rec.Code)
		}
	}
	page, _ := listPage(t, svc, "folder=a")
	if got := strings.Join(paths(page.Items), " "); got != "a/pic.jpg" {
		t.Fatalf("listed %q: a link is listed as a file", got)
	}
}

func TestMediaFileKindAndSize(t *testing.T) {
	svc, a, _, _ := newTestService(t, FolderOptions{SendMedia: true})
	files := map[string][]byte{
		"good.jpg":   jpegBytes(100),
		"fake.jpg":   pngBytes(100), // a PNG with a JPEG's name: its bytes are a picture, so it is sent as one
		"notpic.jpg": []byte("this is text, not a picture at all"),
		"clip.mp4":   mp4Bytes(100),
		"wrong.mp4":  jpegBytes(100), // a picture with a video's name
		"notes.txt":  jpegBytes(100),
		"tiny.png":   []byte("x"),
	}
	for name, data := range files {
		p := filepath.Join(a, name)
		writeFile(t, p, string(data))
		setAge(t, p, time.Hour)
	}
	want := map[string]int{
		"good.jpg": http.StatusOK, "fake.jpg": http.StatusOK, "notpic.jpg": http.StatusUnsupportedMediaType,
		"clip.mp4": http.StatusOK, "wrong.mp4": http.StatusUnsupportedMediaType,
		"notes.txt": http.StatusUnsupportedMediaType, "tiny.png": http.StatusUnsupportedMediaType,
	}
	for name, code := range want {
		rec := getMedia(t, mediaFile(svc), "/media/file?path=a/"+name)
		if rec.Code != code {
			t.Errorf("%s: %d, want %d", name, rec.Code, code)
		}
		if code == http.StatusOK && !bytes.Equal(rec.Body.Bytes(), files[name]) {
			t.Errorf("%s: the bytes differ", name)
		}
	}
	rec := getMedia(t, mediaFile(svc), "/media/file?path=a/good.jpg")
	if rec.Header().Get("Content-Type") != "image/jpeg" || rec.Header().Get("X-Content-Type-Options") != "nosniff" ||
		rec.Header().Get("Content-Length") != "100" {
		t.Errorf("headers: %v", rec.Header())
	}
	if rec := getMedia(t, mediaFile(svc), "/media/file?path=a/pic.jpg"); rec.Code != http.StatusNotFound {
		t.Errorf("a missing file: %d", rec.Code)
	}
}

// The limit is on the file's real size, which is checked on the open file, not on what a header or a name says.
func TestMediaFileSizeLimits(t *testing.T) {
	svc, a, _, _ := newTestService(t, FolderOptions{SendMedia: true})
	big := filepath.Join(a, "big.jpg")
	writeFile(t, big, string(jpegBytes(16)))
	if err := os.Truncate(big, 30<<20+1); err != nil { // sparse: nothing is written
		t.Fatal(err)
	}
	setAge(t, big, time.Hour)
	if rec := getMedia(t, mediaFile(svc), "/media/file?path=a/big.jpg"); rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("a picture over 30 MB: %d", rec.Code)
	}
	video := filepath.Join(a, "long.mp4")
	writeFile(t, video, string(mp4Bytes(16)))
	if err := os.Truncate(video, 400<<20); err != nil { // under 500 MB: a video, and sent in full
		t.Fatal(err)
	}
	setAge(t, video, time.Hour)
	rec := getMedia(t, mediaFile(svc), "/media/file?path=a/long.mp4")
	if rec.Code != http.StatusOK || rec.Body.Len() != 400<<20 {
		t.Fatalf("a video of 400 MB: %d, %d bytes", rec.Code, rec.Body.Len())
	}
	if err := os.Truncate(video, 500<<20+1); err != nil {
		t.Fatal(err)
	}
	setAge(t, video, time.Hour) // truncating made it new, and a new file is left out for now
	if rec := getMedia(t, mediaFile(svc), "/media/file?path=a/long.mp4"); rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("a video over 500 MB: %d", rec.Code)
	}
}

// Windows-style and absolute paths are refused by the same rules as the tools, on every system.
func TestMediaPathRulesAreTheSame(t *testing.T) {
	svc, a, _, _ := newTestService(t, FolderOptions{SendMedia: true})
	writeFile(t, filepath.Join(a, "p.jpg"), string(jpegBytes(64)))
	setAge(t, filepath.Join(a, "p.jpg"), time.Hour)
	for _, p := range []string{`a\p.jpg`, "/a/p.jpg", "a/../p.jpg", "a/p.jpg/", "a:p.jpg", "nope/p.jpg", "a/CON.jpg", ""} {
		if rec := getMedia(t, mediaFile(svc), "/media/file?path="+url.QueryEscape(p)); rec.Code == http.StatusOK {
			t.Errorf("%q was sent", p)
		}
	}
	if rec := getMedia(t, mediaFile(svc), "/media/file?path=a/p.jpg"); rec.Code != http.StatusOK {
		t.Fatalf("the plain path: %d", rec.Code)
	}
}

func TestInitSendMediaNamesAGivenFolder(t *testing.T) {
	base := t.TempDir()
	one, two := filepath.Join(base, "one"), filepath.Join(base, "two")
	for _, d := range []string{one, two} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	c, err := runInit(filepath.Join(base, "cfg"), []string{one, two}, []string{one}, "")
	if err != nil {
		t.Fatal(err)
	}
	if !c.Folders[0].Options.SendMedia || c.Folders[1].Options.SendMedia {
		t.Fatalf("switches: %+v", c.Folders)
	}
	if _, err := runInit(filepath.Join(base, "cfg2"), []string{one}, []string{two}, ""); err == nil {
		t.Fatal("a --send-media folder that was not given with --folder was accepted")
	}
}
