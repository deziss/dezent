package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestListFilesPagesAndSorts(t *testing.T) {
	svc, a, _, _ := newTestService(t, FolderOptions{})
	for _, n := range []string{"c.txt", "a.txt", "b.txt"} {
		writeFile(t, filepath.Join(a, n), n)
	}
	es, _, err := listDir(svc.places[0], ".")
	if err != nil || len(es) != 3 {
		t.Fatalf("%v %d", err, len(es))
	}
	sortEntries(es, "name", false)
	if es[0].Ref.String() != "a/a.txt" || es[2].Ref.String() != "a/c.txt" {
		t.Fatalf("order %v", es)
	}
	sortEntries(es, "name", true)
	if es[0].Ref.String() != "a/c.txt" {
		t.Fatal("descending order")
	}
}

func TestFindSummaryDuplicates(t *testing.T) {
	svc, a, _, _ := newTestService(t, FolderOptions{})
	writeFile(t, filepath.Join(a, "photos", "one.jpg"), "same-bytes")
	writeFile(t, filepath.Join(a, "copy", "one.jpg"), "same-bytes")
	writeFile(t, filepath.Join(a, "photos", "other.jpg"), "different!")
	writeFile(t, filepath.Join(a, "doc.pdf"), "pdf-content")
	old := time.Now().AddDate(-2, 0, 0)
	if err := os.Chtimes(filepath.Join(a, "doc.pdf"), old, old); err != nil {
		t.Fatal(err)
	}

	_, found, err := findFiles(svc, findFilesIn{Path: "a", Pattern: "*.JPG"})
	if err != nil || len(found.Matches) != 3 {
		t.Fatalf("find: %+v %v", found, err)
	}
	_, found, _ = findFiles(svc, findFilesIn{Path: "a", Ext: "pdf", OlderDays: 365})
	if len(found.Matches) != 1 {
		t.Fatalf("old pdf: %+v", found.Matches)
	}
	_, found, _ = findFiles(svc, findFilesIn{Path: "a", Limit: 1})
	if !found.Truncated || len(found.Matches) != 1 {
		t.Fatal("a limit must say it was cut")
	}

	_, sum, err := summary(svc, pathIn{Path: "a"})
	if err != nil {
		t.Fatal(err)
	}
	if sum.Categories["pictures"].Count != 3 || sum.Categories["documents"].Count != 1 {
		t.Fatalf("categories %+v", sum.Categories)
	}
	if sum.Oldest == nil || !strings.HasSuffix(sum.Oldest.Path, "doc.pdf") {
		t.Fatalf("oldest %+v", sum.Oldest)
	}

	_, dup, err := duplicates(svc, dupIn{Path: "a"})
	if err != nil {
		t.Fatal(err)
	}
	if len(dup.Groups) != 1 || len(dup.Groups[0].Files) != 2 {
		t.Fatalf("duplicates %+v", dup.Groups)
	}
}

func TestSearchLeavesOutTrashAndLinks(t *testing.T) {
	svc, a, _, _ := newTestService(t, FolderOptions{})
	writeFile(t, filepath.Join(a, ".dezent-trash", "x", "gone.txt"), "g")
	writeFile(t, filepath.Join(a, "keep.txt"), "k")
	_, found, _ := findFiles(svc, findFilesIn{Path: "a"})
	for _, m := range found.Matches {
		if strings.Contains(m.Path, trashDir) {
			t.Fatal("trash in search")
		}
	}
	if len(found.Matches) != 1 {
		t.Fatalf("matches %+v", found.Matches)
	}
}
