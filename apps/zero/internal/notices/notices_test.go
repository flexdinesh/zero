package notices

import (
	"bytes"
	"compress/gzip"
	"os"
	"strings"
	"testing"
	"testing/fstest"
)

func TestWritePrintsTheLicenseThenTheNotices(t *testing.T) {
	var compressed bytes.Buffer
	writer := gzip.NewWriter(&compressed)
	if _, err := writer.Write([]byte("Third-party notices for Zero\n")); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	var out bytes.Buffer
	if err := write(&out, fstest.MapFS{File + ".gz": {Data: compressed.Bytes()}}); err != nil {
		t.Fatal(err)
	}
	if want := license + "\nThird-party notices for Zero\n"; out.String() != want {
		t.Fatalf("wrote %q, want %q", out.String(), want)
	}
}

func TestWriteSaysWhenTheBuildHasNoNotices(t *testing.T) {
	var out bytes.Buffer
	if err := write(&out, fstest.MapFS{}); err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(out.String(), "MIT License\n") || !strings.Contains(out.String(), "without its third-party notices") {
		t.Fatalf("wrote %q", out.String())
	}
}

func TestWriteFailsOnDamagedNotices(t *testing.T) {
	if err := write(&bytes.Buffer{}, fstest.MapFS{File + ".gz": {Data: []byte("damaged")}}); err == nil {
		t.Fatal("damaged notices were not reported")
	}
}

func TestLicenseIsTheRepositorys(t *testing.T) {
	root, err := os.ReadFile("../../../../LICENSE")
	if err != nil {
		t.Fatal(err)
	}
	if license != string(root) {
		t.Fatal("internal/notices/LICENSE differs from the repository's LICENSE; copy it")
	}
}
