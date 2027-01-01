//go:build windows

package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

// These run on windows-latest in CI. They use only temporary folders.

func TestWindowsMoveNeverReplaces(t *testing.T) {
	svc, a, b, _ := newTestService(t, FolderOptions{})
	writeFile(t, filepath.Join(a, "x.txt"), "mine")
	writeFile(t, filepath.Join(b, "x.txt"), "theirs")
	err := renameNoReplace(svc.places[0], "x.txt", svc.places[1], "x.txt")
	if err != errExists {
		t.Fatalf("got %v, want errExists", err)
	}
	if readString(t, filepath.Join(b, "x.txt")) != "theirs" {
		t.Fatal("the target was replaced")
	}
}

func TestWindowsLinkAndHiddenDetection(t *testing.T) {
	_, a, _, _ := newTestService(t, FolderOptions{})
	writeFile(t, filepath.Join(a, "real.txt"), "r")
	target := filepath.Join(a, "real.txt")
	link := filepath.Join(a, "link.txt")
	if err := os.Symlink(target, link); err != nil {
		t.Skip("creating links needs rights here: ", err)
	}
	li, err := os.Lstat(link)
	if err != nil {
		t.Fatal(err)
	}
	if !isLinkInfo(li) {
		t.Fatal("a symbolic link must be a link")
	}
	// a junction made with cmd, when it can be made: it is a reparse point too
	jn := filepath.Join(a, "junction")
	if out, err := exec.Command("cmd", "/c", "mklink", "/J", jn, a).CombinedOutput(); err == nil {
		ji, err := os.Lstat(jn)
		if err == nil && !isLinkInfo(ji) {
			t.Fatal("a junction must be a link")
		}
	} else {
		t.Logf("no junction made: %s", out)
	}
	// hidden attribute through attrib, when it can be set
	hid := filepath.Join(a, "hidden.txt")
	writeFile(t, hid, "h")
	if err := exec.Command("attrib", "+h", hid).Run(); err == nil {
		hi, _ := os.Lstat(hid)
		if !hiddenAttr(hi) {
			t.Fatal("the hidden attribute must count as hidden")
		}
	}
}

func TestWindowsOwnFileIsNotForeign(t *testing.T) {
	_, a, _, _ := newTestService(t, FolderOptions{})
	writeFile(t, filepath.Join(a, "mine.txt"), "m")
	root, err := os.OpenRoot(a)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	fi, err := root.Lstat("mine.txt")
	if err != nil {
		t.Fatal(err)
	}
	if foreignOwner(root, "mine.txt", fi) {
		t.Fatal("a file this user made must not be foreign")
	}
}

func TestWindowsSameVolumeAndSystemLists(t *testing.T) {
	svc, _, _, _ := newTestService(t, FolderOptions{})
	same, err := sameVolume(svc.places[0].Root, svc.places[1].Root)
	if err != nil || !same {
		t.Fatalf("two folders in one temp directory: %v %v", same, err)
	}
	prefix, exact := sysLists()
	if len(prefix) == 0 || len(exact) == 0 {
		t.Fatal("system folders must be known")
	}
}
