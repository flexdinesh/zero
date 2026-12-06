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

// excludedDirectories are the directory base names zero never scans,
// browses, or discovers projects in.
var excludedDirectories = map[string]bool{".git": true, "node_modules": true, "vendor": true}

// Excluded reports whether zero always skips a directory with this base
// name: .git, node_modules, and vendor.
func Excluded(name string) bool {
	return excludedDirectories[name]
}
