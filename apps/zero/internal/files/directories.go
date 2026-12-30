package files

// Directories lists the absolute paths of the directories a Scan with the
// same options reads, root first, including directories that hold no
// in-scope files, and counts the entries they hold other than .git.
// Watching them sees every change a rescan would; unread directories show
// up as entries of their parents. Symlinked directories are not followed.
// Failure to read root is fatal; unreadable directories below it are
// skipped.
func Directories(root string, options ScanOptions) ([]string, int, error) {
	index, err := Scan(root, options, func(string) bool { return true })
	if err != nil {
		return nil, 0, err
	}
	dirs, entries := index.Directories()
	return dirs, entries, nil
}

// Excluded reports whether zero never scans, browses, or discovers projects
// in a directory with this base name: .git under any name that reaches it
// (IsGit), and exactly node_modules and vendor, so a Vendor folder shows.
func Excluded(name string) bool {
	return name == "node_modules" || name == "vendor" || IsGit(name)
}
