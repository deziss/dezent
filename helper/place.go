package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

// place is a folder the helper may use: its config, its open root and nothing else. Every access goes through Root.
type place struct {
	Name string
	Abs  string
	Root *os.Root
	Opts FolderOptions
}

// Plain reasons, as the tools say them. errExists: a name is taken and nothing was replaced.
var (
	errExists        = errors.New("the name is already taken; nothing was replaced")
	errDifferentDisk = errors.New("the target is on another disk; nothing was moved (moves stay on one disk)")
	errNoNoReplace   = errors.New("this file system cannot rename without replacing; nothing was moved")
	errUnsupported   = errors.New("this system is not supported for changes")
)

// splitRel splits "a/b/c" into "a/b" and "c". A name in the folder itself has the directory ".".
func splitRel(rel string) (dir, name string) {
	i := strings.LastIndexByte(rel, '/')
	if i < 0 {
		return ".", rel
	}
	return rel[:i], rel[i+1:]
}

// openDirChecked opens a folder inside the place and makes sure it is a real folder, not a link that was put in its
// way: the handle must be the one the name points at.
func openDirChecked(p place, dir string) (*os.File, error) {
	f, err := p.Root.Open(dir)
	if err != nil {
		return nil, err
	}
	fi, err := f.Stat()
	if err != nil {
		f.Close()
		return nil, err
	}
	li, err := p.Root.Lstat(dir)
	if err != nil || !fi.IsDir() || isLinkInfo(li) || !os.SameFile(fi, li) {
		f.Close()
		return nil, errors.New("a folder on the way is a link or was changed; nothing was moved")
	}
	return f, nil
}

// checkFolder says why a folder may not be given to the helper, or returns nil. It refuses the root of a disk, the
// home folder, system trees, a link, and any folder that holds the helper's own config or journal, or lies in
// its trash. A folder that was used before, and so has a trash, may be given again.
func checkFolder(abs, cfgDir, home string) error {
	if abs == "" || !filepath.IsAbs(abs) {
		return errors.New("a folder needs an absolute path")
	}
	abs = filepath.Clean(abs)
	li, err := os.Lstat(abs)
	if err != nil {
		return fmt.Errorf("%s: %w", abs, err)
	}
	if isLinkInfo(li) {
		return fmt.Errorf("%s is a link; give the folder itself", abs)
	}
	if !li.IsDir() {
		return fmt.Errorf("%s is not a folder", abs)
	}
	if filepath.Dir(abs) == abs {
		return fmt.Errorf("%s is the root of a disk", abs)
	}
	if same(abs, home) {
		return fmt.Errorf("%s is your home folder; give a folder inside it", abs)
	}
	prefix, exact := sysLists()
	for _, e := range exact {
		if same(abs, e) {
			return fmt.Errorf("%s is a system folder", abs)
		}
	}
	for _, p := range prefix {
		if p != "" && (same(abs, p) || inside(filepath.Clean(p), abs)) {
			return fmt.Errorf("%s is inside a system folder", abs)
		}
	}
	if cfgDir != "" {
		cd := filepath.Clean(cfgDir)
		if same(abs, cd) || inside(abs, cd) {
			return fmt.Errorf("%s holds the helper's own config or journal; choose another folder", abs)
		}
		if inside(cd, abs) {
			return fmt.Errorf("%s is inside the helper's own config folder", abs)
		}
	}
	for _, part := range strings.Split(filepath.ToSlash(abs), "/") {
		if strings.EqualFold(part, trashDir) {
			return fmt.Errorf("%s is inside the helper's trash; choose another folder", abs)
		}
	}
	return nil
}

// same compares two paths: without case on Windows, where names are not case-sensitive.
func same(a, b string) bool {
	a, b = filepath.Clean(a), filepath.Clean(b)
	if runtime.GOOS == "windows" {
		return strings.EqualFold(a, b)
	}
	return a == b
}

// inside: b is a strict descendant of a.
func inside(a, b string) bool {
	a, b = filepath.Clean(a), filepath.Clean(b)
	if runtime.GOOS == "windows" {
		a, b = strings.ToLower(a), strings.ToLower(b)
	}
	return strings.HasPrefix(b, a+string(filepath.Separator))
}
