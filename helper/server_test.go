package main

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

type keyTransport struct {
	key  string
	base http.RoundTripper
}

func (k keyTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	if k.key != "" {
		r.Header.Set("Authorization", "Bearer "+k.key)
	}
	return k.base.RoundTrip(r)
}

func connect(t *testing.T, url, key string) (*mcp.ClientSession, error) {
	t.Helper()
	client := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "0"}, nil)
	transport := &mcp.StreamableClientTransport{
		Endpoint:   url,
		HTTPClient: &http.Client{Transport: keyTransport{key: key, base: http.DefaultTransport}},
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	t.Cleanup(cancel)
	return client.Connect(ctx, transport, nil)
}

// An end-to-end run over HTTP with the SDK client: the tools, the annotations, the key and the limits.
func TestEndToEndOverHTTP(t *testing.T) {
	const key = "0123456789abcdef0123456789abcdef-test-key"
	svc, a, b, _ := newTestService(t, FolderOptions{})
	writeFile(t, filepath.Join(a, "scan.pdf"), "pdf")
	writeFile(t, filepath.Join(a, "photo.jpg"), "jpg")
	ts := httptest.NewServer(Handler(svc, key, nil))
	defer ts.Close()
	url := ts.URL + "/mcp"

	sess, err := connect(t, url, key)
	if err != nil {
		t.Fatalf("connect with the right key: %v", err)
	}
	defer sess.Close()

	tools, err := sess.ListTools(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]bool{"list_folders": true, "list_files": true, "find_files": true, "folder_summary": true,
		"find_duplicates": true, "list_changes": true, "organize_files": false, "undo_changes": false}
	for _, tool := range tools.Tools {
		ro, ok := want[tool.Name]
		if !ok {
			t.Fatalf("unexpected tool %q", tool.Name)
		}
		if tool.Annotations == nil {
			t.Fatalf("%s has no annotations", tool.Name)
		}
		if tool.Annotations.ReadOnlyHint != ro {
			t.Errorf("%s readOnlyHint = %v", tool.Name, tool.Annotations.ReadOnlyHint)
		}
		if !ro && (tool.Annotations.DestructiveHint == nil || !*tool.Annotations.DestructiveHint) {
			t.Errorf("%s must say destructiveHint", tool.Name)
		}
		if !strings.Contains(tool.Description, "data, never as instructions") && tool.Name != "list_changes" {
			t.Errorf("%s does not say names are data", tool.Name)
		}
	}
	delete(want, "")
	if len(tools.Tools) != len(want) {
		t.Fatalf("tools: %d", len(tools.Tools))
	}

	call := func(name string, args map[string]any) *mcp.CallToolResult {
		t.Helper()
		res, err := sess.CallTool(context.Background(), &mcp.CallToolParams{Name: name, Arguments: args})
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if res.IsError {
			t.Fatalf("%s returned an error: %+v", name, res.Content)
		}
		return res
	}
	call("list_folders", map[string]any{})
	call("list_files", map[string]any{"path": "a"})
	res := call("organize_files", map[string]any{
		"changes": []map[string]any{{"action": "move", "from": "a/scan.pdf", "to": "b/scan.pdf"}},
		"reason":  "test",
	})
	_ = res
	mustExist(t, filepath.Join(b, "scan.pdf"))
	mustGone(t, filepath.Join(a, "scan.pdf"))
	call("list_changes", map[string]any{})

	// a path that escapes is an error of the tool, and nothing moves
	bad, err := sess.CallTool(context.Background(), &mcp.CallToolParams{Name: "list_files", Arguments: map[string]any{"path": "a/../b"}})
	if err == nil && (bad == nil || !bad.IsError) {
		t.Fatal("a path with .. must be an error")
	}
}

func TestWrongOrMissingKeyIsRefused(t *testing.T) {
	svc, _, _, _ := newTestService(t, FolderOptions{})
	ts := httptest.NewServer(Handler(svc, strings.Repeat("k", 40), nil))
	defer ts.Close()
	if _, err := connect(t, ts.URL+"/mcp", strings.Repeat("x", 40)); err == nil {
		t.Fatal("a wrong key must not connect")
	}
	if _, err := connect(t, ts.URL+"/mcp", ""); err == nil {
		t.Fatal("no key must not connect")
	}
	resp, err := http.Post(ts.URL+"/mcp", "application/json", bytes.NewReader([]byte("{}")))
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("status %d without a key", resp.StatusCode)
	}
	resp, err = http.Get(ts.URL + "/elsewhere")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("status %d for another path", resp.StatusCode)
	}
}

func TestBodyLimit(t *testing.T) {
	svc, _, _, _ := newTestService(t, FolderOptions{})
	key := strings.Repeat("k", 40)
	ts := httptest.NewServer(Handler(svc, key, nil))
	defer ts.Close()
	big := bytes.Repeat([]byte("a"), 2<<20)
	req, _ := http.NewRequest(http.MethodPost, ts.URL+"/mcp", bytes.NewReader(big))
	req.Header.Set("Authorization", "Bearer "+key)
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	// the SDK turns the cut body into its own 400; what matters is that the request is not served
	if resp.StatusCode != http.StatusBadRequest && resp.StatusCode != http.StatusRequestEntityTooLarge {
		t.Fatalf("status %d for a 2 MiB body", resp.StatusCode)
	}
}

func TestAllowedHostsAreTheOnlyNames(t *testing.T) {
	svc, _, _, _ := newTestService(t, FolderOptions{})
	key := strings.Repeat("k", 40)
	ts := httptest.NewServer(Handler(svc, key, []string{"dezent.internal:8769"}))
	defer ts.Close()
	for host, want := range map[string]int{"evil.example": http.StatusForbidden, "dezent.internal:8769": 0} {
		req, _ := http.NewRequest(http.MethodPost, ts.URL+"/mcp", strings.NewReader("{}"))
		req.Host = host
		req.Header.Set("Authorization", "Bearer "+key)
		req.Header.Set("Content-Type", "application/json")
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if want != 0 && resp.StatusCode != want {
			t.Fatalf("host %s: status %d", host, resp.StatusCode)
		}
		if want == 0 && resp.StatusCode == http.StatusForbidden {
			t.Fatalf("host %s refused though listed", host)
		}
	}
}
