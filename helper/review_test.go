package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestInitRefusesFoldersInEachOther(t *testing.T) {
	base := t.TempDir()
	in := filepath.Join(base, "outer", "inner")
	if err := os.MkdirAll(in, 0o755); err != nil {
		t.Fatal(err)
	}
	for _, order := range [][]string{{filepath.Dir(in), in}, {in, filepath.Dir(in)}} {
		if _, err := runInit(filepath.Join(t.TempDir(), "cfg"), order, nil, ""); err == nil {
			t.Errorf("%v lie in each other and must be refused", order)
		}
	}
}

func TestWithinIgnoresTheCaseOfTheFolder(t *testing.T) {
	if !within(Ref{Folder: "Docs", Parts: []string{"a"}}, Ref{Folder: "docs", Parts: []string{"A", "b"}}) {
		t.Error("docs/A/b lies in Docs/a")
	}
}
