//go:build windows

package main

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Windows: a move is MoveFileEx without MOVEFILE_REPLACE_EXISTING, which fails when the target exists and copies
// nothing across volumes. The parent folders are reached through os.Root and checked first. The last step uses a full
// path, so a junction swapped into a parent in the short gap between the check and the call is not caught. That gap
// is written down in docs/files.md. Not tested on Windows in this build; CI runs the Windows tests.

func platformConfigDir() (string, error) {
	base := os.Getenv("AppData")
	if base == "" {
		return "", errors.New("%AppData% is not set")
	}
	return filepath.Join(base, "dezent-files"), nil
}

// sysPrefix: folders inside these are refused. sysExact: refused only as themselves.
func sysLists() (prefix, exact []string) {
	drive := os.Getenv("SystemDrive")
	if drive == "" {
		drive = "C:"
	}
	for _, v := range []string{"SystemRoot", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432", "ProgramData"} {
		if p := os.Getenv(v); p != "" {
			prefix = append(prefix, p)
		}
	}
	exact = append(exact, filepath.Join(drive, "Users"))
	return prefix, exact
}

func isLinkInfo(fi os.FileInfo) bool {
	if fi.Mode()&os.ModeSymlink != 0 {
		return true
	}
	d, ok := fi.Sys().(*syscall.Win32FileAttributeData)
	return ok && d.FileAttributes&windows.FILE_ATTRIBUTE_REPARSE_POINT != 0
}

func hiddenAttr(fi os.FileInfo) bool {
	d, ok := fi.Sys().(*syscall.Win32FileAttributeData)
	return ok && d.FileAttributes&windows.FILE_ATTRIBUTE_HIDDEN != 0
}

// foreignOwner compares the owner of the entry with the user of this process. It opens the entry through the root
// and asks for its security information. Any error counts as foreign.
func foreignOwner(r *os.Root, rel string, _ os.FileInfo) bool {
	f, err := r.Open(rel)
	if err != nil {
		return true
	}
	defer f.Close()
	sd, err := windows.GetSecurityInfo(windows.Handle(f.Fd()), windows.SE_FILE_OBJECT, windows.OWNER_SECURITY_INFORMATION)
	if err != nil {
		return true
	}
	owner, _, err := sd.Owner()
	if err != nil {
		return true
	}
	token := windows.GetCurrentProcessToken()
	if tu, err := token.GetTokenUser(); err == nil && owner.Equals(tu.User.Sid) {
		return false
	}
	mine, err := newFilesOwner(token)
	return err != nil || !owner.Equals(mine)
}

// newFilesOwner is who Windows writes down as the owner of files this process makes. For an administrator that may be
// the group Administrators in place of the person, and such files are the person's own too.
func newFilesOwner(token windows.Token) (*windows.SID, error) {
	var size uint32
	err := windows.GetTokenInformation(token, windows.TokenOwner, nil, 0, &size)
	if size == 0 {
		return nil, err
	}
	buf := make([]byte, size)
	if err := windows.GetTokenInformation(token, windows.TokenOwner, &buf[0], size, &size); err != nil {
		return nil, err
	}
	sid, err := (*struct{ Owner *windows.SID })(unsafe.Pointer(&buf[0])).Owner.Copy()
	runtime.KeepAlive(buf)
	return sid, err
}

func volumeSerial(r *os.Root) (uint32, error) {
	f, err := r.Open(".")
	if err != nil {
		return 0, err
	}
	defer f.Close()
	var info windows.ByHandleFileInformation
	if err := windows.GetFileInformationByHandle(windows.Handle(f.Fd()), &info); err != nil {
		return 0, err
	}
	return info.VolumeSerialNumber, nil
}

func sameVolume(a, b *os.Root) (bool, error) {
	x, err := volumeSerial(a)
	if err != nil {
		return false, err
	}
	y, err := volumeSerial(b)
	if err != nil {
		return false, err
	}
	return x == y, nil
}

func renameNoReplace(src place, srcRel string, dst place, dstRel string) error {
	sd, _ := splitRel(srcRel)
	dd, _ := splitRel(dstRel)
	for _, p := range []struct {
		pl  place
		dir string
	}{{src, sd}, {dst, dd}} {
		f, err := openDirChecked(p.pl, p.dir)
		if err != nil {
			return err
		}
		f.Close()
	}
	from := filepath.Join(src.Abs, filepath.FromSlash(srcRel))
	to := filepath.Join(dst.Abs, filepath.FromSlash(dstRel))
	pf, err := windows.UTF16PtrFromString(from)
	if err != nil {
		return err
	}
	pt, err := windows.UTF16PtrFromString(to)
	if err != nil {
		return err
	}
	err = windows.MoveFileEx(pf, pt, 0)
	switch {
	case err == nil:
		return nil
	case errors.Is(err, windows.ERROR_ALREADY_EXISTS), errors.Is(err, windows.ERROR_FILE_EXISTS):
		return errExists
	case errors.Is(err, windows.ERROR_NOT_SAME_DEVICE):
		return errDifferentDisk
	}
	return err
}
