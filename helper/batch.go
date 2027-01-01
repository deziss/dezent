package main

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// Change is one step of a batch. From is the source (empty for make_folder); To is the target (empty for trash, which
// the helper places itself).
type Change struct {
	Action string `json:"action" jsonschema:"one of move, rename, make_folder, trash"`
	From   string `json:"from,omitempty" jsonschema:"folder/relative/path that exists (move, rename, trash); empty for make_folder"`
	To     string `json:"to,omitempty" jsonschema:"folder/relative/path that does not exist yet (move, rename, make_folder); empty for trash"`
}

const (
	maxChanges   = 500
	maxReasonLen = 500
	maxWalkCheck = 100000 // entries looked at inside a folder that a change would move
)

// Problem says why a change in a batch is refused. Index is its position, -1 for the batch as a whole.
type Problem struct {
	Index   int    `json:"index"`
	Message string `json:"message"`
}

// resolved is a change after the checks: the places and references it uses.
type resolved struct {
	idx      int
	c        Change
	from, to Ref
	src, dst place
	kind     Kind
	hasFrom  bool
}

// Service holds the places and the journal. One batch runs at a time (mu); undo takes the same lock.
type Service struct {
	cfgDir string
	places []place
	mu     sync.Mutex
	now    func() time.Time
	// hook is called at two points of each change in tests: "before" the rename, "after" it. A non-nil error stops
	// the batch there, as a crash would.
	hook func(stage string, batch string, idx int) error
}

func NewService(cfgDir string, places []place) *Service {
	return &Service{cfgDir: cfgDir, places: places, now: time.Now}
}

func (s *Service) place(name string) (place, bool) {
	for _, p := range s.places {
		if strings.EqualFold(p.Name, name) {
			return p, true
		}
	}
	return place{}, false
}

// Result is what a batch did. Refused is set when the checks failed: then nothing was touched.
type Result struct {
	Batch    string    `json:"batch,omitempty"`
	Refused  []Problem `json:"refused,omitempty"`
	Done     []string  `json:"done"`
	Failed   *Problem  `json:"failed,omitempty"`
	NotTried []string  `json:"not_tried,omitempty"`
	Error    string    `json:"error,omitempty"`
}

// Organize checks the whole batch, then runs it one change at a time, stopping at the first failure.
func (s *Service) Organize(changes []Change, reason string) Result {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	batch, err := newBatchID(now)
	if err != nil {
		return Result{Error: err.Error()}
	}
	rs, probs := s.check(batch, changes, reason)
	if len(probs) > 0 {
		return Result{Refused: probs, Done: []string{}}
	}
	j := journal{path: filepath.Join(journalDir(s.cfgDir), batch+".jsonl")}
	if err := os.MkdirAll(journalDir(s.cfgDir), 0o700); err != nil {
		return Result{Error: err.Error()}
	}
	if err := j.write(jrec{Op: "begin", Batch: batch, Time: now, Changes: changes, Reason: reason}); err != nil {
		return Result{Error: "the journal could not be written; nothing was changed: " + err.Error()}
	}
	res := Result{Batch: batch, Done: []string{}}
	for n, r := range rs {
		if err := j.write(jrec{Op: "intent", Batch: batch, Time: s.now(), Index: r.idx}); err != nil {
			res.NotTried = pathsOf(rs[n:])
			res.Error = "the journal could not be written; this change was not started: " + err.Error()
			return res
		}
		if err := s.hookAt("before", batch, r.idx); err != nil {
			res.Error = "stopped: " + err.Error()
			res.NotTried = pathsOf(rs[n:])
			return res
		}
		if err := s.apply(batch, r); err != nil {
			_ = j.write(jrec{Op: "failed", Batch: batch, Time: s.now(), Index: r.idx, Error: err.Error()})
			res.Failed = &Problem{Index: r.idx, Message: err.Error()}
			res.NotTried = pathsOf(rs[n+1:])
			return res
		}
		if err := s.hookAt("after", batch, r.idx); err != nil {
			res.Error = "stopped: " + err.Error()
			res.NotTried = pathsOf(rs[n+1:])
			return res
		}
		if err := j.write(jrec{Op: "done", Batch: batch, Time: s.now(), Index: r.idx}); err != nil {
			res.Error = "the change was made but its journal line was not written: " + err.Error()
			res.NotTried = pathsOf(rs[n+1:])
			return res
		}
		res.Done = append(res.Done, describe(r))
	}
	return res
}

func (s *Service) hookAt(stage, batch string, idx int) error {
	if s.hook == nil {
		return nil
	}
	return s.hook(stage, batch, idx)
}

func pathsOf(rs []resolved) []string {
	out := make([]string, 0, len(rs))
	for _, r := range rs {
		out = append(out, describe(r))
	}
	return out
}

func describe(r resolved) string {
	switch r.c.Action {
	case "trash":
		return r.from.String() + " → trash"
	case "make_folder":
		return "new folder " + r.to.String()
	}
	return r.from.String() + " → " + r.to.String()
}

// check runs every rule for the batch before the first change. It returns the resolved changes, or the problems.
func (s *Service) check(batch string, changes []Change, reason string) ([]resolved, []Problem) {
	var probs []Problem
	add := func(i int, format string, a ...any) {
		probs = append(probs, Problem{Index: i, Message: fmt.Sprintf(format, a...)})
	}
	if len(changes) == 0 {
		add(-1, "the batch has no changes")
		return nil, probs
	}
	if len(changes) > maxChanges {
		add(-1, "a batch has at most %d changes; this one has %d", maxChanges, len(changes))
		return nil, probs
	}
	if len(reason) > maxReasonLen {
		add(-1, "the reason is longer than %d characters", maxReasonLen)
	}
	var rs []resolved
	made := map[string]bool{} // folders that earlier make_folder changes of this batch will create
	for i, c := range changes {
		r, ok := s.checkOne(batch, i, c, made, add)
		if ok {
			rs = append(rs, r)
			if c.Action == "make_folder" {
				made[lowerKey(r.to)] = true
			}
		}
	}
	if len(probs) > 0 {
		return nil, probs
	}
	s.checkTogether(rs, add)
	if len(probs) > 0 {
		return nil, probs
	}
	return rs, nil
}

func (s *Service) checkOne(batch string, i int, c Change, made map[string]bool, add func(int, string, ...any)) (resolved, bool) {
	r := resolved{idx: i, c: c}
	ok := true
	switch c.Action {
	case "move", "rename":
		if c.From == "" || c.To == "" {
			add(i, "%s needs from and to", c.Action)
			return r, false
		}
	case "trash":
		if c.From == "" || c.To != "" {
			add(i, "trash needs from, and no to: the helper puts the item in its trash")
			return r, false
		}
	case "make_folder":
		if c.From != "" || c.To == "" {
			add(i, "make_folder needs to (the new folder) and no from")
			return r, false
		}
	default:
		add(i, "the action %q is not one of move, rename, make_folder, trash", c.Action)
		return r, false
	}
	var err error
	if c.From != "" {
		if r.from, err = ParsePath(c.From); err != nil {
			add(i, "from: %v", err)
			ok = false
		}
	}
	if c.To != "" {
		if r.to, err = ParsePath(c.To); err != nil {
			add(i, "to: %v", err)
			ok = false
		}
	}
	if !ok {
		return r, false
	}
	if c.Action == "trash" {
		// the trash is inside the same folder: its path is the folder, the trash, the batch and the rest of the path
		r.to = Ref{Folder: r.from.Folder, Parts: append([]string{trashDir, batch}, r.from.Parts...)}
	}
	if c.From != "" {
		src, found := s.place(r.from.Folder)
		if !found {
			add(i, "there is no folder %q in list_folders", r.from.Folder)
			return r, false
		}
		r.src = src
		r.hasFrom = true
		if !s.pathAllowed(src, r.from, i, add, "from") {
			return r, false
		}
		if len(r.from.Parts) == 0 {
			add(i, "a folder itself cannot be moved; move what is in it")
			return r, false
		}
		li, err := src.Root.Lstat(r.from.Rel())
		if err != nil {
			add(i, "%s does not exist", r.from.String())
			return r, false
		}
		r.kind = kindOf(li)
		if r.kind == KindLink {
			add(i, "%s is a link; links are not moved", r.from.String())
			return r, false
		}
		if r.kind == KindOther {
			add(i, "%s is neither a file nor a folder", r.from.String())
			return r, false
		}
		if why := excluded(src, r.from.Rel(), li); why != "" {
			add(i, "%s is left out (%s); change the folder's options to allow it", r.from.String(), why)
			return r, false
		}
		if r.kind == KindDir {
			hidden, stopped := hiddenInside(src, r.from.Rel())
			if stopped {
				add(i, "%s is too big to check; move fewer things at once", r.from.String())
				return r, false
			}
			if hidden != "" {
				add(i, "%s holds %s, which is left out; move that out first or change the options", r.from.String(), hidden)
				return r, false
			}
		}
	}
	if c.Action == "trash" {
		r.dst = r.src
	}
	if c.To != "" && c.Action != "trash" {
		dst, found := s.place(r.to.Folder)
		if !found {
			add(i, "there is no folder %q in list_folders", r.to.Folder)
			return r, false
		}
		r.dst = dst
		if !s.pathAllowed(dst, r.to, i, add, "to") {
			return r, false
		}
		if r.to.Folder != "" && len(r.to.Parts) == 0 {
			add(i, "to is a folder itself; give a name inside it")
			return r, false
		}
		parent := r.to.Parent()
		if !made[lowerKey(parent)] {
			pli, err := dst.Root.Lstat(parent.Rel())
			if parent.Rel() == "" {
				pli, err = dst.Root.Lstat(".")
			}
			if err != nil || !pli.IsDir() || isLinkInfo(pli) {
				add(i, "the folder that should hold %s is missing, is a link, or is not a folder", r.to.String())
				return r, false
			}
		}
		if _, err := dst.Root.Lstat(r.to.Rel()); err == nil {
			add(i, "%s already exists; nothing is replaced", r.to.String())
			return r, false
		} else if !errors.Is(err, fs.ErrNotExist) {
			add(i, "%s cannot be checked: %v", r.to.String(), err)
			return r, false
		}
		if c.Action == "rename" && (!strings.EqualFold(r.from.Folder, r.to.Folder) || !strings.EqualFold(r.from.Parent().Rel(), parent.Rel())) {
			add(i, "a rename keeps the folder; use move to put %s in another folder", r.from.String())
			return r, false
		}
		if c.Action == "move" && r.hasFrom && r.from.Folder != r.to.Folder {
			same, err := sameVolume(r.src.Root, r.dst.Root)
			if err != nil || !same {
				add(i, "%s and %s are on different disks; nothing was moved", r.from.Folder, r.to.Folder)
				return r, false
			}
		}
		if r.hasFrom && lowerKey(r.from) == lowerKey(r.to) {
			add(i, "%s differs only in upper and lower case; use a name in between, in two batches", r.to.String())
			return r, false
		}
		if r.hasFrom && within(r.from, r.to) {
			add(i, "%s cannot go into itself", r.from.String())
			return r, false
		}
	}
	return r, true
}

// pathAllowed checks the names of a path against the folder's options: hidden names, .git and the trash.
func (s *Service) pathAllowed(p place, ref Ref, i int, add func(int, string, ...any), which string) bool {
	for _, part := range ref.Parts {
		if part == trashDir {
			add(i, "%s: the trash folder is not a place to %s things from or to", which, which)
			return false
		}
		if strings.EqualFold(part, gitDir) && !p.Opts.AllowGit {
			add(i, "%s: %s is left out (git); change the folder's options to allow it", which, ref.String())
			return false
		}
		if strings.HasPrefix(part, ".") && !p.Opts.AllowHidden {
			add(i, "%s: %s is a hidden name; change the folder's options to allow it", which, ref.String())
			return false
		}
	}
	return true
}

// hiddenInside returns the first excluded entry inside a folder, or "" when there is none. stopped is set when the
// folder is larger than maxWalkCheck and was not read to the end.
func hiddenInside(p place, rel string) (found string, stopped bool) {
	b := &budget{}
	_ = walkRaw(p, rel, b, func(name string, fi os.FileInfo, childRel string) bool {
		if why := excluded(p, childRel, fi); why != "" {
			found = childRel + " (" + why + ")"
			return false
		}
		return true
	})
	return found, b.stopped && found == ""
}

// walkRaw visits every entry below rel, allowed or not, without following links. It is for the check of a folder
// that a change would move: every entry is looked at, and the first one left out stops it.
func walkRaw(p place, rel string, b *budget, visit func(name string, fi os.FileInfo, childRel string) bool) error {
	f, err := openDirChecked(p, rel)
	if err != nil {
		return err
	}
	des, err := f.ReadDir(-1)
	f.Close()
	if err != nil {
		return err
	}
	for _, de := range des {
		b.visited++
		if b.visited > maxWalkCheck {
			b.stopped = true
			return nil
		}
		childRel := de.Name()
		if rel != "." {
			childRel = rel + "/" + de.Name()
		}
		fi, err := de.Info()
		if err != nil {
			continue
		}
		if !visit(de.Name(), fi, childRel) {
			b.stopped = true
			return nil
		}
		if fi.IsDir() && !isLinkInfo(fi) {
			if err := walkRaw(p, childRel, b, visit); err != nil {
				return err
			}
		}
	}
	return nil
}

// checkTogether compares the changes with each other: no target taken twice, no target that is a source, no source
// inside another source, no target inside a folder that is moved.
func (s *Service) checkTogether(rs []resolved, add func(int, string, ...any)) {
	targets := map[string]int{}
	sources := map[string]int{}
	for _, r := range rs {
		if r.c.From != "" {
			if j, ok := sources[lowerKey(r.from)]; ok {
				add(r.idx, "%s is the source of change %d too", r.from.String(), j)
			}
			sources[lowerKey(r.from)] = r.idx
		}
	}
	for _, r := range rs {
		k := lowerKey(r.to)
		if j, ok := targets[k]; ok {
			add(r.idx, "%s is the target of change %d too", r.to.String(), j)
		}
		targets[k] = r.idx
		if j, ok := sources[k]; ok && j != r.idx {
			add(r.idx, "%s is the source of change %d; a target cannot be a source", r.to.String(), j)
		}
	}
	for _, r := range rs {
		if !r.hasFrom || r.kind != KindDir {
			continue
		}
		for _, o := range rs {
			if o.idx == r.idx || !o.hasFrom {
				continue
			}
			if within(r.from, o.from) {
				add(o.idx, "%s is inside %s, which is moved too", o.from.String(), r.from.String())
			}
			if within(r.from, o.to) {
				add(o.idx, "%s would go into %s, which is moved too", o.to.String(), r.from.String())
			}
		}
	}
}

// apply makes one change. Each rename is no-replace: when the target has appeared since the check, it fails.
func (s *Service) apply(batch string, r resolved) error {
	switch r.c.Action {
	case "make_folder":
		return mapErr(r.dst.Root.Mkdir(r.to.Rel(), 0o755))
	case "move", "rename", "trash":
		parent := path.Dir(r.to.Rel())
		if parent != "." {
			if err := r.dst.Root.MkdirAll(parent, 0o755); err != nil {
				return err
			}
		}
		return renameNoReplace(r.src, r.from.Rel(), r.dst, r.to.Rel())
	}
	return fmt.Errorf("unknown action %q", r.c.Action)
}

func mapErr(err error) error {
	if errors.Is(err, fs.ErrExist) {
		return errExists
	}
	return err
}
