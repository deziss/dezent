package main

import (
	"errors"
	"fmt"
	"io/fs"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

var batchID = regexp.MustCompile(`^[0-9]{8}T[0-9]{6}-[0-9a-f]{8}$`)

// BatchInfo summarises a journal for list_changes.
type BatchInfo struct {
	Batch        string    `json:"batch"`
	Time         time.Time `json:"time"`
	Reason       string    `json:"reason,omitempty"`
	Changes      int       `json:"changes"`
	Done         int       `json:"done"`
	Status       string    `json:"status"`
	UndoPossible bool      `json:"undo_possible"`
}

// UndoResult says what was put back and what was not.
type UndoResult struct {
	Batch       string   `json:"batch"`
	Restored    []string `json:"restored"`
	NotRestored []string `json:"not_restored"`
	EmptyLeft   []string `json:"empty_folders_left,omitempty"`
	Note        string   `json:"note,omitempty"`
}

// state per change, from the journal: the last line that names it.
type chState struct {
	op     string // "", intent, done, failed
	undone bool
}

func (s *Service) readBatch(id string) ([]jrec, int, error) {
	if !batchID.MatchString(id) {
		return nil, 0, errors.New("a batch id looks like 20270101T120000-1a2b3c4d; take it from list_changes")
	}
	return journal{path: filepath.Join(journalDir(s.cfgDir), id+".jsonl")}.read()
}

func states(recs []jrec, n int) []chState {
	st := make([]chState, n)
	for _, r := range recs {
		if r.Index < 0 || r.Index >= n {
			continue
		}
		switch r.Op {
		case "intent", "done", "failed":
			st[r.Index].op = r.Op
		case "undo-done":
			st[r.Index].undone = true
		}
	}
	return st
}

// Undo puts back, in the opposite order, every change that was made. It never overwrites: a source that is taken
// again is reported and left alone. A change that was only started (intent, no result) is put back only when the
// target is there and the source is not, which is what a crash in the middle leaves.
func (s *Service) Undo(id string) (UndoResult, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	recs, bad, err := s.readBatch(id)
	if err != nil {
		return UndoResult{}, err
	}
	var begin *jrec
	for i := range recs {
		switch recs[i].Op {
		case "begin":
			begin = &recs[i]
		case "undone":
			return UndoResult{}, errors.New("this batch is already undone")
		}
	}
	if begin == nil {
		return UndoResult{}, errors.New("no batch with that id")
	}
	j := journal{path: filepath.Join(journalDir(s.cfgDir), id+".jsonl")}
	res := UndoResult{Batch: id, Restored: []string{}, NotRestored: []string{}}
	if bad > 0 {
		res.Note = fmt.Sprintf("%d journal line(s) could not be read and were skipped", bad)
	}
	st := states(recs, len(begin.Changes))
	for i := len(begin.Changes) - 1; i >= 0; i-- {
		c := begin.Changes[i]
		if st[i].undone || st[i].op == "" || st[i].op == "failed" {
			continue
		}
		if err := s.undoOne(id, i, c, st[i].op, &res, j); err != nil {
			res.NotRestored = append(res.NotRestored, fmt.Sprintf("%s: %s", c.From+c.To, err))
			_ = j.write(jrec{Op: "undo-failed", Batch: id, Time: s.now(), Index: i, Error: err.Error()})
		}
	}
	if len(res.NotRestored) == 0 {
		_ = j.write(jrec{Op: "undone", Batch: id, Time: s.now()})
	}
	if len(res.EmptyLeft) > 0 {
		res.Note = strings.TrimSpace(res.Note + " Folders made by the batch are left in place, and are empty: remove them by hand if you want them gone.")
	}
	return res, nil
}

func (s *Service) undoOne(id string, i int, c Change, op string, res *UndoResult, j journal) error {
	switch c.Action {
	case "make_folder":
		ref, err := ParsePath(c.To)
		if err != nil {
			return err
		}
		if p, ok := s.place(ref.Folder); ok {
			if _, err := p.Root.Lstat(ref.Rel()); err == nil {
				res.EmptyLeft = append(res.EmptyLeft, ref.String())
			}
		}
		return nil
	}
	from, err := ParsePath(c.From)
	if err != nil {
		return err
	}
	src, ok := s.place(from.Folder)
	if !ok {
		return fmt.Errorf("there is no folder %q any more", from.Folder)
	}
	var to Ref
	dst := src
	if c.Action == "trash" {
		to = Ref{Folder: from.Folder, Parts: append([]string{trashDir, id}, from.Parts...)}
	} else {
		if to, err = ParsePath(c.To); err != nil {
			return err
		}
		if dst, ok = s.place(to.Folder); !ok {
			return fmt.Errorf("there is no folder %q any more", to.Folder)
		}
	}
	_, toErr := dst.Root.Lstat(to.Rel())
	_, fromErr := src.Root.Lstat(from.Rel())
	toThere := toErr == nil
	fromThere := fromErr == nil
	if op == "intent" && !(toThere && !fromThere) {
		return nil // the change never happened; nothing to put back
	}
	if !toThere {
		return errors.New("it is not where the batch left it")
	}
	if fromThere {
		return errors.New("the original place is taken again; left alone")
	}
	if err := renameNoReplace(dst, to.Rel(), src, from.Rel()); err != nil {
		if errors.Is(err, fs.ErrExist) {
			return errors.New("the original place is taken again; left alone")
		}
		return err
	}
	res.Restored = append(res.Restored, from.String())
	return j.write(jrec{Op: "undo-done", Batch: id, Time: s.now(), Index: i})
}

// List gives the newest batches, at most limit of them.
func (s *Service) List(limit int) ([]BatchInfo, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	names, err := batchFiles(journalDir(s.cfgDir))
	if err != nil {
		return nil, err
	}
	out := []BatchInfo{}
	for _, id := range names {
		if len(out) >= limit {
			break
		}
		if !batchID.MatchString(id) {
			continue
		}
		recs, _, err := s.readBatch(id)
		if err != nil {
			continue
		}
		info := BatchInfo{Batch: id, Status: "unknown"}
		var st []chState
		undone := false
		for _, r := range recs {
			switch r.Op {
			case "begin":
				info.Time, info.Reason, info.Changes = r.Time, r.Reason, len(r.Changes)
				st = make([]chState, len(r.Changes))
			case "undone":
				undone = true
			}
		}
		if st == nil {
			continue
		}
		st = states(recs, len(st))
		failed, interrupted := false, false
		for _, x := range st {
			switch x.op {
			case "done":
				info.Done++
			case "failed":
				failed = true
			case "intent":
				interrupted = true
			}
		}
		switch {
		case undone:
			info.Status = "undone"
		case failed:
			info.Status = "stopped"
		case interrupted:
			info.Status = "interrupted"
		default:
			info.Status = "done"
		}
		info.UndoPossible = !undone && (info.Done > 0 || interrupted)
		out = append(out, info)
	}
	return out, nil
}
