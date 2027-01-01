package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"path"
	"sort"
	"strconv"
	"strings"
	"time"
)

// Pictures and videos for Dezent's library. A folder given the send_media switch lists its pictures and videos over
// GET /media and gives the bytes of one file over GET /media/file, on request. Everything else about the folder stays
// as it is: the same path rules, the same exclusions and the same key as the tools.

// mediaKinds maps the extensions that are sent to their kind and Content-Type.
var mediaKinds = map[string]struct{ kind, mime string }{
	"jpg": {"picture", "image/jpeg"}, "jpeg": {"picture", "image/jpeg"}, "png": {"picture", "image/png"},
	"webp": {"picture", "image/webp"},
	"mp4":  {"video", "video/mp4"}, "mov": {"video", "video/quicktime"}, "webm": {"video", "video/webm"},
}

const (
	// settle: a file changed less than this ago may still be being written, so it is left out and looked at later.
	// The order of the cursor relies on it: a file left out now has a later time than every file taken.
	settle          = 30 * time.Second
	maxPictureBytes = 30 << 20
	maxVideoBytes   = 500 << 20
	defaultMedia    = 100
	maxMedia        = 200
	maxCursor       = 2048
	switchOffNote   = "pictures and videos are not sent for this folder: " +
		"switch them on with the send_media option (see docs/files.md)"
)

// mediaKindOf returns the kind and Content-Type of a file by its extension, and false for any other file.
func mediaKindOf(name string) (kind, mime string, ok bool) {
	ext := strings.TrimPrefix(strings.ToLower(path.Ext(name)), ".")
	m, ok := mediaKinds[ext]
	return m.kind, m.mime, ok
}

// sniffKind says what the first bytes of a file are: a JPEG, PNG or WebP picture, an MP4, MOV or WebM video, or ""
// for anything else. The name is never trusted for this.
func sniffKind(head []byte) string {
	switch {
	case len(head) >= 3 && head[0] == 0xFF && head[1] == 0xD8 && head[2] == 0xFF:
		return "picture"
	case len(head) >= 8 && string(head[:8]) == "\x89PNG\r\n\x1a\n":
		return "picture"
	case len(head) >= 12 && string(head[:4]) == "RIFF" && string(head[8:12]) == "WEBP":
		return "picture"
	case len(head) >= 8 && string(head[4:8]) == "ftyp": // MP4 and MOV
		return "video"
	case len(head) >= 4 && string(head[:4]) == "\x1a\x45\xdf\xa3": // WebM (Matroska)
		return "video"
	}
	return ""
}

// mediaItem is one file in a listing. Cursor is what a caller gives back to go on after it.
type mediaItem struct {
	Path     string    `json:"path"`
	Size     int64     `json:"size"`
	Modified time.Time `json:"modified"`
	Cursor   string    `json:"cursor"`
}

type mediaPage struct {
	Items []mediaItem `json:"items"`
	Next  string      `json:"next"`
	More  bool        `json:"more"`
}

// cursorOf makes the position after a file: its time in nanoseconds, then its path. Files are sorted by that pair.
func cursorOf(path string, mod time.Time) string {
	return strconv.FormatInt(mod.UnixNano(), 10) + " " + path
}

// parseCursor reads a cursor; "" is the start of the folder.
func parseCursor(s string) (nanos int64, file string, err error) {
	if s == "" {
		return 0, "", nil
	}
	if len(s) > maxCursor {
		return 0, "", errCursor
	}
	num, file, ok := strings.Cut(s, " ")
	if !ok {
		return 0, "", errCursor
	}
	nanos, err = strconv.ParseInt(num, 10, 64)
	if err != nil {
		return 0, "", errCursor
	}
	return nanos, file, nil
}

var errCursor = errors.New("the cursor is not one given by /media")

// afterCursor reports whether a file comes after the cursor in the order of the listing.
func afterCursor(it mediaItem, nanos int64, file string) bool {
	n := it.Modified.UnixNano()
	return n > nanos || n == nanos && it.Path > file
}

// listMedia returns the pictures and videos of a folder that come after the cursor, in order, at most limit of them
// and whether more follow. A folder too large to walk in one go is refused rather than listed in part: a partial
// listing would hide the rest from every later page.
func listMedia(p place, cursor string, limit int) (mediaPage, error) {
	nanos, file, err := parseCursor(cursor)
	if err != nil {
		return mediaPage{}, err
	}
	var all []mediaItem
	b := &budget{}
	now := time.Now()
	err = walk(p, ".", b, func(e Entry) bool {
		if e.Kind != KindFile {
			return true
		}
		if _, _, ok := mediaKindOf(path.Base(e.Ref.String())); !ok {
			return true
		}
		if now.Sub(e.Mod) < settle {
			return true
		}
		all = append(all, mediaItem{Path: e.Ref.String(), Size: e.Size, Modified: e.Mod})
		return true
	})
	if err != nil {
		return mediaPage{}, err
	}
	if b.stopped {
		return mediaPage{}, errTooLarge
	}
	sort.Slice(all, func(i, j int) bool {
		a, c := all[i], all[j]
		if a.Modified.Equal(c.Modified) {
			return a.Path < c.Path
		}
		return a.Modified.Before(c.Modified)
	})
	page := mediaPage{Items: []mediaItem{}, Next: cursor}
	for _, it := range all {
		if !afterCursor(it, nanos, file) {
			continue
		}
		if len(page.Items) == limit {
			page.More = true
			break
		}
		it.Cursor = cursorOf(it.Path, it.Modified)
		page.Items = append(page.Items, it)
		page.Next = it.Cursor
	}
	return page, nil
}

var errTooLarge = errors.New("the folder has too many entries to list for pictures and videos")

// reachable says whether a path inside the folder may be opened: every name on the way is a plain folder (or, for
// the last one, a plain file), not a link, and not left out by the folder's options.
func reachable(p place, rel string) error {
	cur := ""
	parts := strings.Split(rel, "/")
	for i, name := range parts {
		if cur == "" {
			cur = name
		} else {
			cur += "/" + name
		}
		li, err := p.Root.Lstat(cur)
		if err != nil {
			return err
		}
		if isLinkInfo(li) {
			return errors.New("a link is never followed")
		}
		if i < len(parts)-1 && !li.IsDir() {
			return errors.New("not a folder on the way")
		}
		if excluded(p, cur, li) != "" {
			return errors.New("left out by the folder's options")
		}
	}
	return nil
}

// mediaList serves GET /media. The handler is wrapped with the key and Host checks by Handler.
func mediaList(svc *Service) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			w.Header().Set("Allow", http.MethodGet)
			http.Error(w, "use GET", http.StatusMethodNotAllowed)
			return
		}
		q := r.URL.Query()
		p, ok := svc.place(q.Get("folder"))
		if !ok {
			http.Error(w, "there is no such folder", http.StatusNotFound)
			return
		}
		if !p.Opts.SendMedia {
			http.Error(w, switchOffNote, http.StatusForbidden)
			return
		}
		limit := defaultMedia
		if s := q.Get("limit"); s != "" {
			n, err := strconv.Atoi(s)
			if err != nil || n < 1 || n > maxMedia {
				http.Error(w, "limit is a number from 1 to 200", http.StatusBadRequest)
				return
			}
			limit = n
		}
		page, err := listMedia(p, q.Get("after"), limit)
		if err != nil {
			if errors.Is(err, errTooLarge) {
				http.Error(w, err.Error(), http.StatusRequestEntityTooLarge)
				return
			}
			if errors.Is(err, errCursor) {
				http.Error(w, err.Error(), http.StatusBadRequest)
				return
			}
			http.Error(w, "the folder could not be read", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		_ = json.NewEncoder(w).Encode(page)
	})
}

// mediaFile serves GET /media/file: the bytes of one picture or video, checked by kind and size before a byte is sent.
func mediaFile(svc *Service) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			w.Header().Set("Allow", http.MethodGet)
			http.Error(w, "use GET", http.StatusMethodNotAllowed)
			return
		}
		ref, err := ParsePath(r.URL.Query().Get("path"))
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		p, ok := svc.place(ref.Folder)
		if !ok {
			http.Error(w, "there is no such folder", http.StatusNotFound)
			return
		}
		if !p.Opts.SendMedia {
			http.Error(w, switchOffNote, http.StatusForbidden)
			return
		}
		if len(ref.Parts) == 0 {
			http.Error(w, "a path names a file inside the folder", http.StatusBadRequest)
			return
		}
		name := ref.Parts[len(ref.Parts)-1]
		wantKind, mime, ok := mediaKindOf(name)
		if !ok {
			http.Error(w, "only JPEG, PNG, WebP, MP4, MOV and WebM files are sent", http.StatusUnsupportedMediaType)
			return
		}
		rel := ref.Rel()
		if err := reachable(p, rel); err != nil {
			// the same answer as for a missing file: what is left out is not named
			http.Error(w, "there is no such file", http.StatusNotFound)
			return
		}
		f, err := openFileChecked(p, rel)
		if err != nil {
			http.Error(w, "the file could not be opened", http.StatusNotFound)
			return
		}
		defer f.Close()
		fi, err := f.Stat()
		if err != nil {
			http.Error(w, "the file could not be read", http.StatusInternalServerError)
			return
		}
		if time.Since(fi.ModTime()) < settle {
			http.Error(w, "the file is still being written: try again in a minute", http.StatusConflict)
			return
		}
		head := make([]byte, 12)
		n, err := io.ReadFull(f, head)
		if err != nil && !errors.Is(err, io.ErrUnexpectedEOF) {
			http.Error(w, "the file could not be read", http.StatusInternalServerError)
			return
		}
		kind := sniffKind(head[:n])
		if kind == "" || kind != wantKind {
			http.Error(w, "the first bytes are not those of the file's type", http.StatusUnsupportedMediaType)
			return
		}
		limit := int64(maxPictureBytes)
		if kind == "video" {
			limit = maxVideoBytes
		}
		if fi.Size() > limit {
			http.Error(w, fmt.Sprintf("this %s is larger than %d MB", kind, limit>>20), http.StatusRequestEntityTooLarge)
			return
		}
		if _, err := f.Seek(0, io.SeekStart); err != nil {
			http.Error(w, "the file could not be read", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", mime)
		w.Header().Set("Content-Length", strconv.FormatInt(fi.Size(), 10))
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Cache-Control", "no-store")
		// Only the size checked above is sent, even if the file grew since: the length in the header stays true.
		_, _ = io.CopyN(w, f, min(fi.Size(), limit))
	})
}
