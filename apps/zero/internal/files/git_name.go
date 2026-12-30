package files

import (
	"strings"
	"unicode/utf8"
)

// IsGit reports whether a base name opens git's own .git entry on some file
// system (decision 0218): .git in any case, as macOS disks ignore case, with
// any of the code points HFS+ ignores, as git's protectHFS checks. Every
// check that hides or refuses .git by name uses it.
func IsGit(name string) bool {
	const git = ".git"
	matched := 0
	for _, char := range name {
		if hfsIgnores(char) {
			continue
		}
		if 'A' <= char && char <= 'Z' {
			char += 'a' - 'A'
		}
		if matched == len(git) || char >= utf8.RuneSelf || byte(char) != git[matched] {
			return false
		}
		matched++
	}
	return matched == len(git)
}

// hfsIgnores reports whether HFS+ drops char when it compares names.
func hfsIgnores(char rune) bool {
	switch {
	case 0x200c <= char && char <= 0x200f, 0x202a <= char && char <= 0x202e, 0x206a <= char && char <= 0x206f, char == 0xfeff:
		return true
	}
	return false
}

// insideGit reports whether a slash-separated relative path is or lies below
// a .git entry.
func insideGit(rel string) bool {
	for _, part := range strings.Split(rel, "/") {
		if IsGit(part) {
			return true
		}
	}
	return false
}
