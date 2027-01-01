package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// newTestService makes two folders a and b, and a config folder, all inside a temporary directory. Nothing outside
// t.TempDir() is touched.
func newTestService(t *testing.T, opts FolderOptions) (*Service, string, string, string) {
	t.Helper()
	base := t.TempDir()
	cfg := filepath.Join(base, "cfg")
	a := filepath.Join(base, "a")
	b := filepath.Join(base, "b")
	for _, d := range []string{cfg, a, b} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	ra, err := os.OpenRoot(a)
	if err != nil {
		t.Fatal(err)
	}
	rb, err := os.OpenRoot(b)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ra.Close(); rb.Close() })
	svc := NewService(cfg, []place{
		{Name: "a", Abs: a, Root: ra, Opts: opts},
		{Name: "b", Abs: b, Root: rb, Opts: opts},
	})
	return svc, a, b, cfg
}

func writeFile(t *testing.T, p, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func mustExist(t *testing.T, p string) {
	t.Helper()
	if _, err := os.Lstat(p); err != nil {
		t.Fatalf("%s should exist: %v", p, err)
	}
}

func mustGone(t *testing.T, p string) {
	t.Helper()
	if _, err := os.Lstat(p); err == nil {
		t.Fatalf("%s should not exist", p)
	}
}

func readString(t *testing.T, p string) string {
	t.Helper()
	b, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func hasProblem(probs []Problem, sub string) bool {
	for _, p := range probs {
		if strings.Contains(p.Message, sub) {
			return true
		}
	}
	return false
}

func noJournal(t *testing.T, cfg string) {
	t.Helper()
	names, _ := batchFiles(journalDir(cfg))
	if len(names) != 0 {
		t.Fatalf("a refused batch must not write a journal, found %v", names)
	}
}

var _ = time.Second
