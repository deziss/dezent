package main

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path"
	"sort"
	"strings"
	"time"
)

// Kind is what an entry is. Links are reported as links and never followed.
type Kind string

const (
	KindFile  Kind = "file"
	KindDir   Kind = "folder"
	KindLink  Kind = "link"
	KindOther Kind = "other"
)

func kindOf(fi os.FileInfo) Kind {
	switch {
	case isLinkInfo(fi):
		return KindLink
	case fi.IsDir():
		return KindDir
	case fi.Mode().IsRegular():
		return KindFile
	}
	return KindOther
}

// excluded says why an entry is left out of listings and changes, or "" when it is allowed. The trash folder is
// always left out; the others follow the folder's options.
func excluded(p place, rel string, fi os.FileInfo) string {
	name := path.Base(rel)
	switch {
	case name == trashDir:
		return "trash"
	case strings.EqualFold(name, gitDir) && !p.Opts.AllowGit:
		return "git"
	case (strings.HasPrefix(name, ".") || hiddenAttr(fi)) && !p.Opts.AllowHidden:
		return "hidden"
	case isLinkInfo(fi): // shown as a link, never followed or moved: whose it is doesn't matter, and it can't be opened
		return ""
	case !p.Opts.AllowOtherOwners && foreignOwner(p.Root, rel, fi):
		return "another owner"
	}
	return ""
}

// Entry is one item found in a folder.
type Entry struct {
	Ref  Ref
	Kind Kind
	Size int64
	Mod  time.Time
	info os.FileInfo
}

// maxVisit bounds any walk: a folder with millions of files is reported as cut short, not read to the end.
const maxVisit = 200000

type budget struct {
	visited int
	stopped bool
}

// listDir returns the allowed entries directly in rel. Entries that are left out are counted, not named.
func listDir(p place, rel string) ([]Entry, int, error) {
	f, err := openDirChecked(p, rel)
	if err != nil {
		return nil, 0, err
	}
	defer f.Close()
	des, err := f.ReadDir(-1)
	if err != nil {
		return nil, 0, err
	}
	var out []Entry
	left := 0
	for _, de := range des {
		childRel := de.Name()
		if rel != "." {
			childRel = rel + "/" + de.Name()
		}
		fi, err := de.Info()
		if err != nil {
			left++
			continue
		}
		if excluded(p, childRel, fi) != "" {
			left++
			continue
		}
		out = append(out, Entry{Ref: refOf(p, childRel), Kind: kindOf(fi), Size: fi.Size(), Mod: fi.ModTime(), info: fi})
	}
	return out, left, nil
}

// refOf builds the reference of a folder-relative path; "." is the folder itself.
func refOf(p place, rel string) Ref {
	if rel == "." || rel == "" {
		return Ref{Folder: p.Name}
	}
	return Ref{Folder: p.Name, Parts: strings.Split(rel, "/")}
}

// walk visits every allowed entry below rel, depth first, without following links. It stops at maxVisit.
func walk(p place, rel string, b *budget, visit func(e Entry) bool) error {
	if b.stopped {
		return nil
	}
	entries, _, err := listDir(p, rel)
	if err != nil {
		return err
	}
	for _, e := range entries {
		if b.stopped {
			return nil
		}
		b.visited++
		if b.visited > maxVisit {
			b.stopped = true
			return nil
		}
		if !visit(e) {
			b.stopped = true
			return nil
		}
		if e.Kind == KindDir {
			if err := walk(p, strings.Join(e.Ref.Parts, "/"), b, visit); err != nil {
				return err
			}
		}
	}
	return nil
}

// Summary is the count of an area by kind of file.
type Summary struct {
	Count int64 `json:"count"`
	Bytes int64 `json:"bytes"`
}

var categories = map[string]string{
	"jpg": "pictures", "jpeg": "pictures", "png": "pictures", "gif": "pictures", "webp": "pictures", "heic": "pictures", "bmp": "pictures", "tif": "pictures", "tiff": "pictures",
	"mp4": "video", "mov": "video", "mkv": "video", "avi": "video", "webm": "video", "m4v": "video",
	"mp3": "audio", "m4a": "audio", "wav": "audio", "flac": "audio", "ogg": "audio", "aac": "audio",
	"pdf": "documents", "doc": "documents", "docx": "documents", "odt": "documents", "txt": "documents", "md": "documents", "rtf": "documents",
	"xls": "documents", "xlsx": "documents", "ods": "documents", "csv": "documents", "ppt": "documents", "pptx": "documents", "odp": "documents",
	"zip": "archives", "tar": "archives", "gz": "archives", "tgz": "archives", "7z": "archives", "rar": "archives", "bz2": "archives", "xz": "archives",
}

func categoryOf(name string) string {
	ext := strings.TrimPrefix(strings.ToLower(path.Ext(name)), ".")
	if c, ok := categories[ext]; ok {
		return c
	}
	return "other"
}

// matchName tests a glob against a name, as a person writes it: case-insensitive.
func matchName(pattern, name string) bool {
	if pattern == "" {
		return true
	}
	ok, err := path.Match(strings.ToLower(pattern), strings.ToLower(name))
	return err == nil && ok
}

// sha256Of hashes a file through its folder. The contents are read for the hash only and never returned.
func sha256Of(p place, rel string) (string, int64, error) {
	f, err := openFileChecked(p, rel)
	if err != nil {
		return "", 0, err
	}
	defer f.Close()
	h := sha256.New()
	n, err := io.Copy(h, f)
	if err != nil {
		return "", 0, err
	}
	return hex.EncodeToString(h.Sum(nil)), n, nil
}

// openFileChecked opens a regular file through the root and checks that it is the file the name points at.
func openFileChecked(p place, rel string) (*os.File, error) {
	li, err := p.Root.Lstat(rel)
	if err != nil {
		return nil, err
	}
	if !li.Mode().IsRegular() {
		return nil, errors.New("not a regular file")
	}
	f, err := p.Root.Open(rel)
	if err != nil {
		return nil, err
	}
	fi, err := f.Stat()
	if err != nil || !os.SameFile(fi, li) {
		f.Close()
		return nil, errors.New("the file was changed while it was read")
	}
	return f, nil
}

// sortEntries orders entries by name, size or time; ties are broken by name so that pages are stable.
func sortEntries(es []Entry, by string, desc bool) {
	sort.SliceStable(es, func(i, j int) bool {
		a, b := es[i], es[j]
		var less, eq bool
		switch by {
		case "size":
			eq = a.Size == b.Size
			less = a.Size < b.Size
		case "time":
			eq = a.Mod.Equal(b.Mod)
			less = a.Mod.Before(b.Mod)
		default:
			eq = true
		}
		if !eq {
			if desc {
				return !less
			}
			return less
		}
		if desc {
			return a.Ref.String() > b.Ref.String()
		}
		return a.Ref.String() < b.Ref.String()
	})
}
