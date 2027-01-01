package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"
	"sort"
	"strings"
	"time"
)

// A journal is one file per batch, JSON lines, in the config folder (never in a folder the helper changes). Every
// line is written and fsynced before the next step. The lines are:
//
//	begin       the batch and its changes, once, before anything else
//	intent      before change i: a crash after this line is seen on the next look
//	done/failed after change i
//	undo-done / undo-failed  for each change reversed by undo
//	undone      when every change was put back
type jrec struct {
	Op      string    `json:"op"`
	Batch   string    `json:"batch"`
	Time    time.Time `json:"time"`
	Index   int       `json:"index,omitempty"`
	Changes []Change  `json:"changes,omitempty"`
	Reason  string    `json:"reason,omitempty"`
	Error   string    `json:"error,omitempty"`
}

type journal struct {
	path string
}

func (j journal) write(r jrec) error {
	b, err := json.Marshal(r)
	if err != nil {
		return err
	}
	f, err := os.OpenFile(j.path, os.O_WRONLY|os.O_APPEND|os.O_CREATE, 0o600)
	if err != nil {
		return err
	}
	if _, err := f.Write(append(b, '\n')); err != nil {
		f.Close()
		return err
	}
	if err := f.Sync(); err != nil {
		f.Close()
		return err
	}
	return f.Close()
}

// read returns the records of a batch. A line that is not JSON (a torn last write) is counted and skipped.
func (j journal) read() ([]jrec, int, error) {
	f, err := os.Open(j.path)
	if err != nil {
		return nil, 0, err
	}
	defer f.Close()
	var out []jrec
	bad := 0
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 64<<10), 8<<20)
	for sc.Scan() {
		var r jrec
		if json.Unmarshal(sc.Bytes(), &r) != nil {
			bad++
			continue
		}
		out = append(out, r)
	}
	return out, bad, sc.Err()
}

// newBatchID is a sortable time stamp and 8 random hex digits.
func newBatchID(now time.Time) (string, error) {
	var b [4]byte
	if err := randRead(b[:]); err != nil {
		return "", err
	}
	return fmt.Sprintf("%s-%x", now.UTC().Format("20060102T150405"), b), nil
}

// batchFiles lists the journals, newest first.
func batchFiles(dir string) ([]string, error) {
	ents, err := os.ReadDir(dir)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, err
	}
	var names []string
	for _, e := range ents {
		if strings.HasSuffix(e.Name(), ".jsonl") && e.Type().IsRegular() {
			names = append(names, strings.TrimSuffix(e.Name(), ".jsonl"))
		}
	}
	sort.Sort(sort.Reverse(sort.StringSlice(names)))
	return names, nil
}
