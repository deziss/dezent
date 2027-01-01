//go:build linux

package main

import (
	"os"
	"path/filepath"
	"syscall"

	"golang.org/x/sys/unix"
)

// Linux: a move is renameat2 with RENAME_NOREPLACE, done from directory handles. The handles come from os.Root, so
// every folder on the way was reached inside its root. os.Root.Rename cannot be used: it replaces the target. And
// os.Root.Link cannot span two roots, which a move between folders needs.

func platformConfigDir() (string, error) {
	if x := os.Getenv("XDG_CONFIG_HOME"); filepath.IsAbs(x) {
		return filepath.Join(x, "dezent-files"), nil
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(home, ".config", "dezent-files"), nil
}

// sysPrefix are system trees: a folder inside one of them is refused. sysExact are refused only as themselves, so that
// a person's own folders under /home stay allowed.
func sysLists() (prefix, exact []string) {
	return []string{"/bin", "/boot", "/dev", "/etc", "/lib", "/lib32", "/lib64", "/libx32", "/opt", "/proc", "/root", "/run", "/sbin", "/sys", "/usr", "/var"},
		[]string{"/", "/home"}
}

func isLinkInfo(fi os.FileInfo) bool { return fi.Mode()&os.ModeSymlink != 0 }

func hiddenAttr(os.FileInfo) bool { return false }

// foreignOwner: the owner of the entry is not the person running the helper. Without a uid it counts as foreign.
func foreignOwner(_ *os.Root, _ string, fi os.FileInfo) bool {
	st, ok := fi.Sys().(*syscall.Stat_t)
	return !ok || st.Uid != uint32(os.Getuid())
}

func sameVolume(a, b *os.Root) (bool, error) {
	fa, err := a.Stat(".")
	if err != nil {
		return false, err
	}
	fb, err := b.Stat(".")
	if err != nil {
		return false, err
	}
	sa, ok1 := fa.Sys().(*syscall.Stat_t)
	sb, ok2 := fb.Sys().(*syscall.Stat_t)
	if !ok1 || !ok2 {
		return false, errUnsupported
	}
	return sa.Dev == sb.Dev, nil
}

// renameNoReplace moves src/srcRel to dst/dstRel and fails, touching nothing, when the target exists.
func renameNoReplace(src place, srcRel string, dst place, dstRel string) error {
	sd, sn := splitRel(srcRel)
	dd, dn := splitRel(dstRel)
	sf, err := openDirChecked(src, sd)
	if err != nil {
		return err
	}
	defer sf.Close()
	df, err := openDirChecked(dst, dd)
	if err != nil {
		return err
	}
	defer df.Close()
	err = unix.Renameat2(int(sf.Fd()), sn, int(df.Fd()), dn, unix.RENAME_NOREPLACE)
	switch err {
	case nil:
		return nil
	case unix.EEXIST:
		return errExists
	case unix.EXDEV:
		return errDifferentDisk
	case unix.EINVAL, unix.ENOSYS, unix.EOPNOTSUPP:
		return errNoNoReplace
	}
	return err
}
