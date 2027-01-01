package main

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestCheckFolderRefusals(t *testing.T) {
	base := t.TempDir()
	home := filepath.Join(base, "home")
	cfg := filepath.Join(base, "home", ".config", "dezent-files")
	ok := filepath.Join(home, "Documents")
	for _, d := range []string{ok, cfg} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := checkFolder(ok, cfg, home); err != nil {
		t.Fatalf("a folder inside home is fine: %v", err)
	}
	if err := checkFolder(home, cfg, home); err == nil {
		t.Error("the home folder itself must be refused")
	}
	if err := checkFolder(home, filepath.Join(home, "x"), home); err == nil {
		t.Error("home must be refused even when config is elsewhere")
	}
	if err := checkFolder(filepath.Dir(base), cfg, home); err == nil {
		t.Error("a parent of the config folder must be refused")
	}
	if err := checkFolder(filepath.Join(home, ".config"), cfg, home); err == nil {
		t.Error("a folder holding the config must be refused")
	}
	if err := checkFolder("relative/path", cfg, home); err == nil {
		t.Error("a relative path must be refused")
	}
	if err := checkFolder(filepath.Join(base, "nope"), cfg, home); err == nil {
		t.Error("a missing folder must be refused")
	}
	// a folder used before has a trash, and may be given again; the trash itself may not
	withTrash := filepath.Join(home, "Old")
	if err := os.MkdirAll(filepath.Join(withTrash, trashDir), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := checkFolder(withTrash, cfg, home); err != nil {
		t.Errorf("a folder that was used before must be allowed: %v", err)
	}
	if err := checkFolder(filepath.Join(withTrash, trashDir), cfg, home); err == nil {
		t.Error("the trash itself must be refused")
	}
	// a link is not a folder to give
	link := filepath.Join(home, "link")
	if err := os.Symlink(ok, link); err == nil {
		if err := checkFolder(link, cfg, home); err == nil {
			t.Error("a link must be refused")
		}
	}
	if runtime.GOOS != "windows" {
		if err := checkFolder("/", cfg, home); err == nil {
			t.Error("the root of the disk must be refused")
		}
		if err := checkFolder("/usr/share", cfg, home); err == nil {
			t.Error("a system tree must be refused")
		}
	}
}

func TestInitWritesOnceWithPrivateFile(t *testing.T) {
	base := t.TempDir()
	cfg := filepath.Join(base, "cfg")
	folder := filepath.Join(base, "work")
	if err := os.MkdirAll(folder, 0o755); err != nil {
		t.Fatal(err)
	}
	c, err := runInit(cfg, []string{folder}, nil, "127.0.0.1:8769")
	if err != nil {
		t.Fatal(err)
	}
	if len(c.Key) < 43 {
		t.Fatalf("key is %d characters", len(c.Key))
	}
	if len(c.Folders) != 1 || c.Folders[0].Name != "work" || c.Folders[0].Path != folder {
		t.Fatalf("folders %+v", c.Folders)
	}
	if _, err := runInit(cfg, []string{folder}, nil, ""); err == nil || !strings.Contains(err.Error(), "not replaced") {
		t.Fatalf("a second init must not replace the config: %v", err)
	}
	if runtime.GOOS != "windows" {
		fi, err := os.Stat(configFile(cfg))
		if err != nil {
			t.Fatal(err)
		}
		if fi.Mode().Perm() != 0o600 {
			t.Fatalf("config mode %v, want 0600", fi.Mode().Perm())
		}
	}
	loaded, err := LoadConfig(configFile(cfg))
	if err != nil || loaded.Key != c.Key {
		t.Fatalf("reload: %v", err)
	}
}

func TestLoadConfigRefusesShortKeyAndDuplicateNames(t *testing.T) {
	dir := t.TempDir()
	f := filepath.Join(dir, "c.json")
	if err := os.WriteFile(f, []byte(`{"key":"short","folders":[]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadConfig(f); err == nil {
		t.Fatal("a short key must be refused")
	}
	long := strings.Repeat("k", 40)
	dup := `{"key":"` + long + `","folders":[{"name":"A","path":"/x"},{"name":"a","path":"/y"}]}`
	if err := os.WriteFile(f, []byte(dup), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadConfig(f); err == nil {
		t.Fatal("folder names that differ only by case must be refused")
	}
}

func TestIsLoopback(t *testing.T) {
	for addr, want := range map[string]bool{
		"127.0.0.1:8769": true, "localhost:8769": true, "[::1]:8769": true,
		"0.0.0.0:8769": false, "192.168.1.5:8769": false, "nonsense": false,
	} {
		if IsLoopback(addr) != want {
			t.Errorf("IsLoopback(%q) = %v", addr, !want)
		}
	}
}
