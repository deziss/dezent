//go:build linux

package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestLinuxRenameNoReplaceAndLinkTargets(t *testing.T) {
	svc, a, b, _ := newTestService(t, FolderOptions{})
	writeFile(t, filepath.Join(a, "x.txt"), "mine")
	writeFile(t, filepath.Join(b, "x.txt"), "theirs")
	if err := renameNoReplace(svc.places[0], "x.txt", svc.places[1], "x.txt"); err != errExists {
		t.Fatalf("got %v, want errExists", err)
	}
	if readString(t, filepath.Join(b, "x.txt")) != "theirs" || readString(t, filepath.Join(a, "x.txt")) != "mine" {
		t.Fatal("neither file may change")
	}
	// a symlink is renamed as a link, never its target
	target := filepath.Join(a, "x.txt")
	if err := os.Symlink(target, filepath.Join(a, "l")); err != nil {
		t.Fatal(err)
	}
	if err := renameNoReplace(svc.places[0], "l", svc.places[0], "l2"); err != nil {
		t.Fatal(err)
	}
	li, err := os.Lstat(filepath.Join(a, "l2"))
	if err != nil || !isLinkInfo(li) {
		t.Fatal("the link must stay a link")
	}
}

func TestLinuxOwnFileIsNotForeign(t *testing.T) {
	_, a, _, _ := newTestService(t, FolderOptions{})
	writeFile(t, filepath.Join(a, "mine.txt"), "m")
	root, err := os.OpenRoot(a)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	fi, _ := root.Lstat("mine.txt")
	if foreignOwner(root, "mine.txt", fi) {
		t.Fatal("own file counted as foreign")
	}
}
