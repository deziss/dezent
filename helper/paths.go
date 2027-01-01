package main

import (
	"errors"

	"regexp"
	"strings"
)

// Paths the tools take are always "folder/rel/path" with "/", on every system. They are checked here, before the
// operating system sees them, and the names are the same everywhere so that a batch that is fine on Linux is fine
// on Windows too.

const (
	trashDir  = ".dezent-trash"
	gitDir    = ".git"
	maxName   = 200 // bytes; a Windows name is at most 255 UTF-16 units, so this is well inside the limit
	maxDepth  = 64
	maxPathLn = 1024
)

var folderName = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`)

// reservedWin are the device names Windows keeps for itself, with or without an extension.
var reservedWin = map[string]bool{
	"CON": true, "PRN": true, "AUX": true, "NUL": true,
	"COM1": true, "COM2": true, "COM3": true, "COM4": true, "COM5": true, "COM6": true, "COM7": true, "COM8": true, "COM9": true,
	"LPT1": true, "LPT2": true, "LPT3": true, "LPT4": true, "LPT5": true, "LPT6": true, "LPT7": true, "LPT8": true, "LPT9": true,
}

// validName checks one name inside a folder: no separators, no dots-only, no trailing dot or space, no Windows
// device names, no stream marks.
func validName(name string) error {
	switch {
	case name == "" || name == "." || name == "..":
		return errors.New("a name is empty, or is the dot or double-dot name")
	case len(name) > maxName:
		return errors.New("a name is too long")
	case strings.ContainsAny(name, "/\\:\x00"):
		return errors.New("a name has / \\ : or a NUL character")
	case strings.HasSuffix(name, ".") || strings.HasSuffix(name, " "):
		return errors.New("a name ends with a dot or a space")
	}
	base := strings.ToUpper(name)
	if i := strings.IndexByte(base, '.'); i >= 0 {
		base = base[:i]
	}
	if reservedWin[strings.TrimRight(base, " ")] {
		return errors.New("a name is a reserved device name on Windows")
	}
	return nil
}

// Ref is a parsed path: the folder and the names inside it. Rel is "" for the folder itself.
type Ref struct {
	Folder string
	Parts  []string
}

// Rel joins the names inside the folder with "/".
func (r Ref) Rel() string { return strings.Join(r.Parts, "/") }

// String is the path as the tools show it: "folder/rel/path".
func (r Ref) String() string {
	if len(r.Parts) == 0 {
		return r.Folder
	}
	return r.Folder + "/" + r.Rel()
}

// Parent is the reference to the folder that holds this one; for a folder itself it is the folder.
func (r Ref) Parent() Ref {
	if len(r.Parts) == 0 {
		return r
	}
	return Ref{Folder: r.Folder, Parts: r.Parts[:len(r.Parts)-1]}
}

// ParsePath checks a path from a tool. It refuses absolute paths, drive letters, UNC, .., NUL and everything
// validName refuses. The folder name must be one the config knows; that check is made by the caller.
func ParsePath(p string) (Ref, error) {
	if p == "" {
		return Ref{}, errors.New("a path is empty")
	}
	if len(p) > maxPathLn {
		return Ref{}, errors.New("a path is too long")
	}
	if strings.ContainsAny(p, "\\\x00") || strings.HasPrefix(p, "/") || strings.Contains(p, ":") {
		return Ref{}, errors.New("a path must be folder/relative/path with / only: no \\, no :, no leading /, no absolute paths")
	}
	if strings.HasSuffix(p, "/") {
		return Ref{}, errors.New("a path does not end with /")
	}
	names := strings.Split(p, "/")
	if len(names) > maxDepth {
		return Ref{}, errors.New("a path is too deep")
	}
	if !folderName.MatchString(names[0]) {
		return Ref{}, errors.New("the first part of a path is a folder name from list_folders")
	}
	ref := Ref{Folder: names[0]}
	for _, n := range names[1:] {
		if err := validName(n); err != nil {
			return Ref{}, err
		}
		ref.Parts = append(ref.Parts, n)
	}
	return ref, nil
}

// within reports whether b is a (strict) descendant of a, compared without case on every system.
func within(a, b Ref) bool {
	if !strings.EqualFold(a.Folder, b.Folder) || len(b.Parts) <= len(a.Parts) {
		return false
	}
	for i := range a.Parts {
		if !strings.EqualFold(a.Parts[i], b.Parts[i]) {
			return false
		}
	}
	return true
}

// lowerKey is the key for "same name" checks: case-insensitive everywhere, as on Windows.
func lowerKey(r Ref) string { return strings.ToLower(r.String()) }
