package main

import (
	"fmt"
	"os"
)

// openPlaces opens every configured folder as an os.Root. A folder that has gone, or is now a link, stops serve.
func openPlaces(c *Config) ([]place, error) {
	var out []place
	for _, f := range c.Folders {
		li, err := os.Lstat(f.Path)
		if err != nil {
			closePlaces(out)
			return nil, fmt.Errorf("folder %s: %w", f.Name, err)
		}
		if isLinkInfo(li) || !li.IsDir() {
			closePlaces(out)
			return nil, fmt.Errorf("folder %s is no longer a plain folder", f.Name)
		}
		root, err := os.OpenRoot(f.Path)
		if err != nil {
			closePlaces(out)
			return nil, err
		}
		out = append(out, place{Name: f.Name, Abs: f.Path, Root: root, Opts: f.Options})
	}
	return out, nil
}

func closePlaces(ps []place) {
	for _, p := range ps {
		_ = p.Root.Close()
	}
}
