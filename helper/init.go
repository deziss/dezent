package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// folderNameFor makes a folder name from the last part of the path, and adds -2, -3 when one is taken already.
func folderNameFor(abs string, taken []Folder) string {
	base := filepath.Base(abs)
	var b strings.Builder
	for _, r := range base {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9', r == '-', r == '_', r == '.':
			b.WriteRune(r)
		default:
			b.WriteByte('-')
		}
	}
	name := strings.Trim(b.String(), "-.")
	if name == "" {
		name = "folder"
	}
	if len(name) > 60 {
		name = name[:60]
	}
	for n := 1; ; n++ {
		cand := name
		if n > 1 {
			cand = fmt.Sprintf("%s-%d", name, n)
		}
		free := true
		for _, f := range taken {
			if strings.EqualFold(f.Name, cand) {
				free = false
			}
		}
		if free {
			return cand
		}
	}
}

// runInit writes a new config for the given folders and returns the key, which is shown once.
func runInit(cfgDir string, folders, sendMedia []string, listen string) (*Config, error) {
	if len(folders) == 0 {
		return nil, errors.New("give at least one --folder PATH")
	}
	// --send-media must name a folder that is also given with --folder: a switch for nothing is a typo to report.
	want := map[string]bool{}
	for _, p := range sendMedia {
		abs, err := filepath.Abs(p)
		if err != nil {
			return nil, err
		}
		want[filepath.Clean(abs)] = true
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return nil, err
	}
	cfgFile := configFile(cfgDir)
	if _, err := os.Lstat(cfgFile); err == nil {
		return nil, fmt.Errorf("a config already exists at %s; it is not replaced", cfgFile)
	}
	key, err := NewKey()
	if err != nil {
		return nil, err
	}
	c := &Config{Key: key, Listen: listen}
	for _, p := range folders {
		abs, err := filepath.Abs(p)
		if err != nil {
			return nil, err
		}
		if err := checkFolder(abs, cfgDir, home); err != nil {
			return nil, err
		}
		for _, f := range c.Folders {
			if same(f.Path, abs) {
				return nil, fmt.Errorf("%s is given twice", abs)
			}
			if inside(f.Path, abs) || inside(abs, f.Path) {
				return nil, fmt.Errorf("%s and %s lie in each other; give only one of them", f.Path, abs)
			}
		}
		on := false
		for w := range want {
			if same(w, abs) {
				on = true
				delete(want, w)
			}
		}
		opts := FolderOptions{SendMedia: on}
		c.Folders = append(c.Folders, Folder{Name: folderNameFor(abs, c.Folders), Path: abs, Options: opts})
	}
	for w := range want { // what is left named nothing given with --folder
		return nil, fmt.Errorf("--send-media %s is not one of the --folder paths", w)
	}
	if err := SaveNewConfig(cfgFile, c); err != nil {
		return nil, err
	}
	return c, nil
}
