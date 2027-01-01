package main

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

// Config is the one file the helper keeps: its key, its address and the folders it may touch. It is written once by
// init and read by serve. The key is in it, so the file is private to the person (mode 0600 on Linux; under the
// person's own AppData on Windows).
type Config struct {
	Key          string   `json:"key"`
	Listen       string   `json:"listen,omitempty"`
	AllowedHosts []string `json:"allowed_hosts,omitempty"`
	Folders      []Folder `json:"folders"`
}

// Folder is one folder the helper may use. Each one has its own options: the next release adds a switch here.
type Folder struct {
	Name    string        `json:"name"`
	Path    string        `json:"path"`
	Options FolderOptions `json:"options"`
}

// FolderOptions leave things out unless switched on. All are off by default.
type FolderOptions struct {
	AllowHidden      bool `json:"allow_hidden"`
	AllowGit         bool `json:"allow_git"`
	AllowOtherOwners bool `json:"allow_other_owners"`
	// SendMedia lets pictures and videos of this folder be listed and fetched over /media. Off, nothing of the
	// folder's contents leaves the computer, as before.
	SendMedia bool `json:"send_media"`
}

const minKeyLen = 32

// ConfigDir is where the config and the journal live. It is outside every folder the helper is given.
func ConfigDir() (string, error) {
	return platformConfigDir()
}

func configFile(dir string) string { return filepath.Join(dir, "config.json") }
func journalDir(dir string) string { return filepath.Join(dir, "journal") }

// NewKey makes a key of 32 random bytes, which is 43 characters of base64url.
func NewKey() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

// LoadConfig reads the config and checks what serve needs: a key of at least 32 characters and folder names that
// are unique without case.
func LoadConfig(file string) (*Config, error) {
	b, err := os.ReadFile(file)
	if err != nil {
		return nil, fmt.Errorf("no config at %s: run init first", file)
	}
	var c Config
	if err := json.Unmarshal(b, &c); err != nil {
		return nil, fmt.Errorf("the config at %s is not valid: %w", file, err)
	}
	if len(c.Key) < minKeyLen {
		return nil, errors.New("the key in the config is shorter than 32 characters: run init again")
	}
	seen := map[string]bool{}
	for _, f := range c.Folders {
		if !folderName.MatchString(f.Name) {
			return nil, fmt.Errorf("folder name %q is not allowed", f.Name)
		}
		k := strings.ToLower(f.Name)
		if seen[k] {
			return nil, fmt.Errorf("folder name %q is given twice", f.Name)
		}
		seen[k] = true
	}
	return &c, nil
}

// SaveNewConfig writes a config that does not exist yet. It never overwrites one: O_EXCL makes a second init fail.
func SaveNewConfig(file string, c *Config) error {
	if err := os.MkdirAll(filepath.Dir(file), 0o700); err != nil {
		return err
	}
	b, err := json.MarshalIndent(c, "", "  ")
	if err != nil {
		return err
	}
	f, err := os.OpenFile(file, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		if errors.Is(err, fs.ErrExist) {
			return fmt.Errorf("a config already exists at %s; it is not replaced. Move it away by hand to start over", file)
		}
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

// FolderByName finds a configured folder; names are compared without case.
func (c *Config) FolderByName(name string) *Folder {
	for i := range c.Folders {
		if strings.EqualFold(c.Folders[i].Name, name) {
			return &c.Folders[i]
		}
	}
	return nil
}
