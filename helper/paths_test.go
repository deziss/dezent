package main

import "testing"

// Rule 2 and the path rules: hostile input is refused before the system sees it.
func TestParsePathRefusesHostileInput(t *testing.T) {
	bad := []string{
		"", "a/", "/abs/x", "a/../b", "a/./b", "a//b", "a/..", "../x", "a\\b", "a/b\\c", "C:/x", "a/C:x", "a:stream",
		"a/x\x00y", "a/CON", "a/con.txt", "a/LPT1.log", "a/NUL", "a/name.", "a/name ", "a/" + longName(),
		"bad folder/x", "-x/y", "", "a/" + deepPath(70),
		"//server/share/x", `\\server\share`,
	}
	for _, p := range bad {
		if _, err := ParsePath(p); err == nil {
			t.Errorf("ParsePath(%q) was accepted", p)
		}
	}
}

func TestParsePathAcceptsPlainPaths(t *testing.T) {
	r, err := ParsePath("a/photos/2027/jan.jpg")
	if err != nil {
		t.Fatal(err)
	}
	if r.Folder != "a" || r.Rel() != "photos/2027/jan.jpg" || r.String() != "a/photos/2027/jan.jpg" {
		t.Fatalf("got %+v", r)
	}
	if _, err := ParsePath("a/my file (1).txt"); err != nil {
		t.Fatalf("spaces and brackets are fine: %v", err)
	}
	if _, err := ParsePath("a/CONSOLE.txt"); err != nil {
		t.Fatalf("CONSOLE is not a device name: %v", err)
	}
}

func TestWithinIsCaseInsensitive(t *testing.T) {
	a, _ := ParsePath("a/Photos")
	b, _ := ParsePath("a/photos/x.jpg")
	if !within(a, b) || within(b, a) || within(a, a) {
		t.Fatal("within is wrong")
	}
}

func longName() string {
	b := make([]byte, 201)
	for i := range b {
		b[i] = 'x'
	}
	return string(b)
}

func deepPath(n int) string {
	s := ""
	for i := 0; i < n; i++ {
		if i > 0 {
			s += "/"
		}
		s += "d"
	}
	return s
}
