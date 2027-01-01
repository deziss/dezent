//go:build !linux && !windows

package main

import (
	"errors"
	"os"
)

// Other systems: the helper is built for Linux and Windows. Here it can list and read, but it refuses every change.

var errUnsupported = errors.New("this system is not supported for changes")

func platformConfigDir() (string, error) { return "", errUnsupported }

func sysLists() (prefix, exact []string) { return nil, []string{"/"} }

func isLinkInfo(fi os.FileInfo) bool { return fi.Mode()&os.ModeSymlink != 0 }

func hiddenAttr(os.FileInfo) bool { return false }

func foreignOwner(*os.Root, string, os.FileInfo) bool { return true }

func sameVolume(*os.Root, *os.Root) (bool, error) { return false, errUnsupported }

func renameNoReplace(place, string, place, string) error { return errUnsupported }
