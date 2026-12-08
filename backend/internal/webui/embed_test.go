package webui

import (
	"io/fs"
	"testing"
)

func TestDistFS(t *testing.T) {
	t.Parallel()

	dist, err := DistFS()
	if err != nil {
		t.Fatalf("DistFS() error = %v", err)
	}

	info, err := fs.Stat(dist, ".gitkeep")
	if err != nil {
		t.Fatalf("fs.Stat(.gitkeep) error = %v", err)
	}
	if info.IsDir() {
		t.Fatalf("expected .gitkeep to be a file")
	}
}
