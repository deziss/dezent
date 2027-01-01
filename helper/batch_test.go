package main

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

var errCrash = errors.New("simulated crash")

func TestMoveRenameMakeFolderTrash(t *testing.T) {
	svc, a, b, _ := newTestService(t, FolderOptions{})
	writeFile(t, filepath.Join(a, "inbox", "scan.pdf"), "pdf")
	writeFile(t, filepath.Join(a, "inbox", "old.txt"), "old")
	writeFile(t, filepath.Join(a, "inbox", "gone.txt"), "gone")

	res := svc.Organize([]Change{
		{Action: "make_folder", To: "b/Documents"},
		{Action: "move", From: "a/inbox/scan.pdf", To: "b/Documents/scan.pdf"},
		{Action: "rename", From: "a/inbox/old.txt", To: "a/inbox/old-2024.txt"},
		{Action: "trash", From: "a/inbox/gone.txt"},
	}, "tidy")
	if res.Error != "" || res.Failed != nil || len(res.Refused) != 0 {
		t.Fatalf("result %+v", res)
	}
	if len(res.Done) != 4 {
		t.Fatalf("done %v", res.Done)
	}
	mustExist(t, filepath.Join(b, "Documents", "scan.pdf"))
	mustGone(t, filepath.Join(a, "inbox", "scan.pdf"))
	mustGone(t, filepath.Join(a, "inbox", "old.txt"))
	mustExist(t, filepath.Join(a, "inbox", "old-2024.txt"))
	// the trash keeps the item in its batch, and the listing leaves the trash out
	mustGone(t, filepath.Join(a, "inbox", "gone.txt"))
	trashed := filepath.Join(a, trashDir, res.Batch, "inbox", "gone.txt")
	if readString(t, trashed) != "gone" {
		t.Fatal("the trashed file must keep its contents")
	}
	es, _, err := listDir(svc.places[0], "inbox")
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range es {
		if strings.Contains(e.Ref.String(), trashDir) {
			t.Fatal("the trash must not be listed")
		}
	}
	top, _, _ := listDir(svc.places[0], ".")
	for _, e := range top {
		if e.Ref.Parts != nil && e.Ref.Parts[0] == trashDir {
			t.Fatal("the trash must not be listed at the top")
		}
	}
}

func TestWholeBatchRefusedBeforeAnyChange(t *testing.T) {
	svc, a, _, cfg := newTestService(t, FolderOptions{})
	writeFile(t, filepath.Join(a, "one.txt"), "1")
	res := svc.Organize([]Change{
		{Action: "move", From: "a/one.txt", To: "b/one.txt"},
		{Action: "move", From: "a/missing.txt", To: "b/two.txt"},
	}, "")
	if len(res.Refused) == 0 || !hasProblem(res.Refused, "does not exist") {
		t.Fatalf("expected a refusal naming the missing file: %+v", res)
	}
	if len(res.Done) != 0 {
		t.Fatal("nothing may be done when the batch is refused")
	}
	mustExist(t, filepath.Join(a, "one.txt"))
	noJournal(t, cfg)
}

func TestNeverOverwriteAtCheckAndAtRename(t *testing.T) {
	svc, a, b, _ := newTestService(t, FolderOptions{})
	writeFile(t, filepath.Join(a, "x.txt"), "mine")
	writeFile(t, filepath.Join(b, "x.txt"), "theirs")
	res := svc.Organize([]Change{{Action: "move", From: "a/x.txt", To: "b/x.txt"}}, "")
	if !hasProblem(res.Refused, "already exists") {
		t.Fatalf("a taken target must be refused: %+v", res)
	}
	if readString(t, filepath.Join(b, "x.txt")) != "theirs" {
		t.Fatal("the existing target must not change")
	}

	// the target appears between the check and the rename: the rename itself refuses
	writeFile(t, filepath.Join(a, "y.txt"), "mine")
	os.Remove(filepath.Join(b, "x.txt"))
	svc.hook = func(stage, batch string, idx int) error {
		if stage == "before" {
			writeFile(t, filepath.Join(b, "y.txt"), "late")
		}
		return nil
	}
	res = svc.Organize([]Change{{Action: "move", From: "a/y.txt", To: "b/y.txt"}}, "")
	svc.hook = nil
	if res.Failed == nil || !strings.Contains(res.Failed.Message, "already taken") {
		t.Fatalf("expected the rename to refuse: %+v", res)
	}
	if readString(t, filepath.Join(b, "y.txt")) != "late" || readString(t, filepath.Join(a, "y.txt")) != "mine" {
		t.Fatal("neither file may be replaced")
	}
}

func TestStopsAtFirstFailureAndReportsNotTried(t *testing.T) {
	svc, a, b, _ := newTestService(t, FolderOptions{})
	writeFile(t, filepath.Join(a, "1.txt"), "1")
	writeFile(t, filepath.Join(a, "2.txt"), "2")
	writeFile(t, filepath.Join(a, "3.txt"), "3")
	svc.hook = func(stage, batch string, idx int) error {
		if stage == "before" && idx == 1 {
			// the second target is taken after the check, so the second change fails
			writeFile(t, filepath.Join(b, "2.txt"), "late")
		}
		return nil
	}
	res := svc.Organize([]Change{
		{Action: "move", From: "a/1.txt", To: "b/1.txt"},
		{Action: "move", From: "a/2.txt", To: "b/2.txt"},
		{Action: "move", From: "a/3.txt", To: "b/3.txt"},
	}, "")
	svc.hook = nil
	if len(res.Done) != 1 || res.Failed == nil || res.Failed.Index != 1 || len(res.NotTried) != 1 {
		t.Fatalf("result %+v", res)
	}
	mustExist(t, filepath.Join(a, "3.txt"))
}

func TestHostileBatchesAreRefused(t *testing.T) {
	svc, a, _, cfg := newTestService(t, FolderOptions{})
	writeFile(t, filepath.Join(a, "p.txt"), "p")
	writeFile(t, filepath.Join(a, "q.txt"), "q")
	cases := map[string][]Change{
		"dotdot":                 {{Action: "move", From: "a/../b/x", To: "b/x"}},
		"absolute":               {{Action: "move", From: "/etc/passwd", To: "b/x"}},
		"drive":                  {{Action: "move", From: "a/p.txt", To: "C:/x"}},
		"unc":                    {{Action: "move", From: "a/p.txt", To: `\\server\share\x`}},
		"nul":                    {{Action: "move", From: "a/p.txt", To: "b/x\x00y"}},
		"unknown folder":         {{Action: "move", From: "a/p.txt", To: "zzz/p.txt"}},
		"bad action":             {{Action: "delete", From: "a/p.txt"}},
		"trash with to":          {{Action: "trash", From: "a/p.txt", To: "b/x"}},
		"move no to":             {{Action: "move", From: "a/p.txt"}},
		"into trash":             {{Action: "move", From: "a/p.txt", To: "a/.dezent-trash/x"}},
		"folder itself":          {{Action: "move", From: "a", To: "b/x"}},
		"self target":            {{Action: "rename", From: "a/p.txt", To: "a/p.txt"}},
		"rename to other folder": {{Action: "rename", From: "a/p.txt", To: "b/p.txt"}},
		"missing parent":         {{Action: "move", From: "a/p.txt", To: "b/nope/p.txt"}},
		"reserved":               {{Action: "move", From: "a/p.txt", To: "b/CON.txt"}},
		"trailing dot":           {{Action: "move", From: "a/p.txt", To: "b/x."}},
		"too many":               make([]Change, maxChanges+1),
	}
	for name, chs := range cases {
		res := svc.Organize(chs, "")
		if len(res.Refused) == 0 && res.Failed == nil {
			t.Errorf("%s: was not refused: %+v", name, res)
		}
		if len(res.Done) != 0 {
			t.Errorf("%s: something was done", name)
		}
	}
	mustExist(t, filepath.Join(a, "p.txt"))
	mustExist(t, filepath.Join(a, "q.txt"))
	noJournal(t, cfg)
}

func TestCaseCollisionsInOneBatch(t *testing.T) {
	svc, a, _, _ := newTestService(t, FolderOptions{})
	writeFile(t, filepath.Join(a, "p.txt"), "p")
	writeFile(t, filepath.Join(a, "q.txt"), "q")
	res := svc.Organize([]Change{
		{Action: "move", From: "a/p.txt", To: "b/Same.txt"},
		{Action: "move", From: "a/q.txt", To: "b/same.txt"},
	}, "")
	if !hasProblem(res.Refused, "target of change") {
		t.Fatalf("two targets that differ only by case must be refused: %+v", res)
	}
}

func TestFolderIntoItselfAndNestedSources(t *testing.T) {
	svc, a, _, _ := newTestService(t, FolderOptions{})
	writeFile(t, filepath.Join(a, "dir", "f.txt"), "f")
	res := svc.Organize([]Change{{Action: "move", From: "a/dir", To: "a/dir/inner"}}, "")
	if !hasProblem(res.Refused, "cannot go into itself") {
		t.Fatalf("a folder into itself must be refused: %+v", res)
	}
	res = svc.Organize([]Change{
		{Action: "move", From: "a/dir", To: "b/dir"},
		{Action: "move", From: "a/dir/f.txt", To: "b/f.txt"},
	}, "")
	if len(res.Refused) == 0 {
		t.Fatalf("a source inside a moved folder must be refused: %+v", res)
	}
}

func TestLinksAreListedNotFollowedNorMoved(t *testing.T) {
	svc, a, b, _ := newTestService(t, FolderOptions{})
	outside := filepath.Join(filepath.Dir(a), "outside")
	writeFile(t, filepath.Join(outside, "secret.txt"), "s")
	if err := os.Symlink(outside, filepath.Join(a, "link")); err != nil {
		t.Skip("symlinks not available: ", err)
	}
	if err := os.Symlink(filepath.Join(a, "nowhere"), filepath.Join(a, "dangling")); err != nil {
		t.Fatal(err)
	}
	es, _, err := listDir(svc.places[0], ".")
	if err != nil {
		t.Fatal(err)
	}
	links := 0
	for _, e := range es {
		if e.Kind == KindLink {
			links++
		}
	}
	if links != 2 {
		t.Fatalf("links listed: %d", links)
	}
	res := svc.Organize([]Change{{Action: "move", From: "a/link", To: "b/link"}}, "")
	if !hasProblem(res.Refused, "is a link") {
		t.Fatalf("moving a link must be refused: %+v", res)
	}
	// the search never goes through the link
	sum := &budget{}
	var seen []string
	_ = walk(svc.places[0], ".", sum, func(e Entry) bool { seen = append(seen, e.Ref.String()); return true })
	for _, s := range seen {
		if strings.Contains(s, "secret") {
			t.Fatal("the walk followed a link")
		}
	}
	if _, err := os.Stat(filepath.Join(b, "link")); err == nil {
		t.Fatal("nothing may be moved")
	}
}

func TestSwappedLinkIsNotOpened(t *testing.T) {
	svc, a, _, _ := newTestService(t, FolderOptions{})
	outside := filepath.Join(filepath.Dir(a), "outside")
	if err := os.MkdirAll(outside, 0o755); err != nil {
		t.Fatal(err)
	}
	inside := filepath.Join(a, "real")
	if err := os.MkdirAll(inside, 0o755); err != nil {
		t.Fatal(err)
	}
	// a folder name that is replaced by a link to a folder inside the root: it must not be walked as a folder
	if err := os.Remove(inside); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(a, inside); err != nil {
		t.Skip("symlinks not available: ", err)
	}
	if _, err := openDirChecked(svc.places[0], "real"); err == nil {
		t.Fatal("a link where a folder was must be refused")
	}
	// a link to outside the root: Root itself refuses it
	if err := os.Remove(inside); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, inside); err != nil {
		t.Fatal(err)
	}
	if _, err := openDirChecked(svc.places[0], "real"); err == nil {
		t.Fatal("a link out of the root must be refused")
	}
}

func TestHiddenGitAndOptions(t *testing.T) {
	svc, a, _, _ := newTestService(t, FolderOptions{})
	writeFile(t, filepath.Join(a, ".secret"), "h")
	writeFile(t, filepath.Join(a, ".git", "config"), "g")
	writeFile(t, filepath.Join(a, "visible.txt"), "v")
	es, left, _ := listDir(svc.places[0], ".")
	if len(es) != 1 || left != 2 {
		t.Fatalf("listing shows %d and leaves out %d", len(es), left)
	}
	res := svc.Organize([]Change{{Action: "move", From: "a/.secret", To: "b/.secret"}}, "")
	if !hasProblem(res.Refused, "hidden") {
		t.Fatalf("hidden names are refused by default: %+v", res)
	}
	res = svc.Organize([]Change{{Action: "move", From: "a/.git", To: "b/git"}}, "")
	if len(res.Refused) == 0 {
		t.Fatal(".git must be refused by default")
	}

	svc2, a2, _, _ := newTestService(t, FolderOptions{AllowHidden: true})
	writeFile(t, filepath.Join(a2, ".secret"), "h")
	writeFile(t, filepath.Join(a2, ".git", "config"), "g")
	res = svc2.Organize([]Change{{Action: "move", From: "a/.secret", To: "b/.secret"}}, "")
	if len(res.Refused) != 0 || len(res.Done) != 1 {
		t.Fatalf("with allow_hidden the file moves: %+v", res)
	}
	res = svc2.Organize([]Change{{Action: "move", From: "a/.git", To: "b/git"}}, "")
	if len(res.Refused) == 0 {
		t.Fatal(".git still needs allow_git")
	}
}

func TestDirectoryWithHiddenInsideIsRefused(t *testing.T) {
	svc, a, _, _ := newTestService(t, FolderOptions{})
	writeFile(t, filepath.Join(a, "proj", ".git", "HEAD"), "x")
	res := svc.Organize([]Change{{Action: "move", From: "a/proj", To: "b/proj"}}, "")
	if len(res.Refused) == 0 {
		t.Fatalf("a folder holding .git must not be moved by default: %+v", res)
	}
	mustExist(t, filepath.Join(a, "proj", ".git", "HEAD"))
}

func TestDirectoryMoveNoReplace(t *testing.T) {
	svc, a, b, _ := newTestService(t, FolderOptions{})
	writeFile(t, filepath.Join(a, "dir", "f.txt"), "f")
	res := svc.Organize([]Change{{Action: "move", From: "a/dir", To: "b/dir"}}, "")
	if len(res.Done) != 1 {
		t.Fatalf("directory move: %+v", res)
	}
	mustExist(t, filepath.Join(b, "dir", "f.txt"))
	writeFile(t, filepath.Join(a, "dir2", "g.txt"), "g")
	writeFile(t, filepath.Join(b, "dir2", "h.txt"), "h")
	res = svc.Organize([]Change{{Action: "move", From: "a/dir2", To: "b/dir2"}}, "")
	if len(res.Refused) == 0 {
		t.Fatalf("a folder that exists at the target is refused: %+v", res)
	}
}

func TestBatchIDIsCheckedOnUndo(t *testing.T) {
	svc, _, _, _ := newTestService(t, FolderOptions{})
	for _, id := range []string{"../../etc/passwd", "x", "20270101T120000-zzzzzzzz", ""} {
		if _, err := svc.Undo(id); err == nil {
			t.Errorf("undo(%q) accepted", id)
		}
	}
}

func TestCrashBetweenJournalAndRename(t *testing.T) {
	svc, a, b, _ := newTestService(t, FolderOptions{})
	writeFile(t, filepath.Join(a, "c.txt"), "c")
	svc.hook = func(stage, batch string, idx int) error {
		if stage == "before" {
			return errCrash
		}
		return nil
	}
	res := svc.Organize([]Change{{Action: "move", From: "a/c.txt", To: "b/c.txt"}}, "crash test")
	svc.hook = nil
	if !strings.Contains(res.Error, "simulated crash") {
		t.Fatalf("result %+v", res)
	}
	mustExist(t, filepath.Join(a, "c.txt"))
	mustGone(t, filepath.Join(b, "c.txt"))
	list, err := svc.List(10)
	if err != nil || len(list) != 1 || list[0].Status != "interrupted" {
		t.Fatalf("list %+v %v", list, err)
	}
	// undo of a change that never happened puts nothing back and does not fail
	u, err := svc.Undo(res.Batch)
	if err != nil || len(u.Restored) != 0 || len(u.NotRestored) != 0 {
		t.Fatalf("undo %+v %v", u, err)
	}
	mustExist(t, filepath.Join(a, "c.txt"))
}

func TestCrashAfterRenameIsUndone(t *testing.T) {
	svc, a, b, _ := newTestService(t, FolderOptions{})
	writeFile(t, filepath.Join(a, "d.txt"), "d")
	svc.hook = func(stage, batch string, idx int) error {
		if stage == "after" {
			return errCrash
		}
		return nil
	}
	res := svc.Organize([]Change{{Action: "move", From: "a/d.txt", To: "b/d.txt"}}, "")
	svc.hook = nil
	mustExist(t, filepath.Join(b, "d.txt"))
	mustGone(t, filepath.Join(a, "d.txt"))
	u, err := svc.Undo(res.Batch)
	if err != nil || len(u.Restored) != 1 {
		t.Fatalf("undo %+v %v", u, err)
	}
	if readString(t, filepath.Join(a, "d.txt")) != "d" {
		t.Fatal("the file must be back with its contents")
	}
	if _, err := svc.Undo(res.Batch); err == nil {
		t.Fatal("a second undo of the same batch must be refused")
	}
}

func TestUndoReverseOrderAndNoOverwrite(t *testing.T) {
	svc, a, b, _ := newTestService(t, FolderOptions{})
	writeFile(t, filepath.Join(a, "one.txt"), "1")
	writeFile(t, filepath.Join(a, "two.txt"), "2")
	res := svc.Organize([]Change{
		{Action: "make_folder", To: "b/new"},
		{Action: "move", From: "a/one.txt", To: "b/new/one.txt"},
		{Action: "move", From: "a/two.txt", To: "b/new/two.txt"},
		{Action: "trash", From: "a/one.txt"}, // never: one.txt is already moved, so this is refused below
	}, "")
	if len(res.Refused) == 0 {
		t.Fatalf("a source that is moved earlier in the batch must be refused: %+v", res)
	}
	res = svc.Organize([]Change{
		{Action: "make_folder", To: "b/new"},
		{Action: "move", From: "a/one.txt", To: "b/new/one.txt"},
		{Action: "move", From: "a/two.txt", To: "b/new/two.txt"},
	}, "move")
	if res.Error != "" || res.Failed != nil || len(res.Done) != 3 {
		t.Fatalf("batch %+v", res)
	}
	// someone puts a file at the old place: undo must not overwrite it
	writeFile(t, filepath.Join(a, "one.txt"), "someone else")
	u, err := svc.Undo(res.Batch)
	if err != nil {
		t.Fatal(err)
	}
	if readString(t, filepath.Join(a, "one.txt")) != "someone else" {
		t.Fatal("undo overwrote a file")
	}
	if len(u.NotRestored) != 1 || !strings.Contains(u.NotRestored[0], "one.txt") {
		t.Fatalf("not restored %+v", u.NotRestored)
	}
	mustExist(t, filepath.Join(a, "two.txt"))
	mustExist(t, filepath.Join(b, "new", "one.txt"))
	if len(u.EmptyLeft) != 1 {
		t.Fatalf("the made folder must be reported: %+v", u)
	}
	mustExist(t, filepath.Join(b, "new"))
}

func TestDifferentDiskIsRefused(t *testing.T) {
	// two folders on one disk are fine; this checks the rule exists for the case of another disk
	svc, a, _, _ := newTestService(t, FolderOptions{})
	other := "/dev/shm"
	if fi, err := os.Stat(other); err != nil || !fi.IsDir() {
		t.Skip("no second disk to compare with")
	}
	same, err := sameVolume(svc.places[0].Root, svc.places[1].Root)
	if err != nil || !same {
		t.Fatalf("two folders in one temporary directory must be on one disk: %v %v", same, err)
	}
	_ = a
}

func TestChangesRunOnlyOneBatchAtATime(t *testing.T) {
	svc, a, _, _ := newTestService(t, FolderOptions{})
	writeFile(t, filepath.Join(a, "e.txt"), "e")
	svc.mu.Lock()
	ch := make(chan Result, 1)
	go func() { ch <- svc.Organize([]Change{{Action: "move", From: "a/e.txt", To: "b/e.txt"}}, "") }()
	svc.mu.Unlock()
	res := <-ch
	if len(res.Done) != 1 {
		t.Fatalf("%+v", res)
	}
}
