// Command dezent-files lets Dezent organize the files of one person's computer. It serves MCP over HTTP on loopback
// by default, with a key, and changes files only through the rules in the package comments.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"strings"
	"syscall"
)

// version is set at build time with -ldflags "-X main.version=...".
var version = "dev"

const defaultListen = "127.0.0.1:8769"

const usage = `usage:
  dezent-files init --folder PATH [--folder PATH] [--send-media PATH] [--listen ADDR] [--config-dir DIR]
  dezent-files serve [--listen ADDR] [--config-dir DIR]
  dezent-files folders [--config-dir DIR]
  dezent-files version
`

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "dezent-files:", err)
		os.Exit(1)
	}
}

type folderFlags []string

func (f *folderFlags) String() string     { return strings.Join(*f, ",") }
func (f *folderFlags) Set(v string) error { *f = append(*f, v); return nil }

func run(args []string) error {
	if len(args) == 0 {
		fmt.Fprint(os.Stderr, usage)
		return errors.New("a command is needed")
	}
	cmd, rest := args[0], args[1:]
	fs := flag.NewFlagSet(cmd, flag.ContinueOnError)
	var folders folderFlags
	listen := fs.String("listen", "", "address to listen on (default "+defaultListen+")")
	cfgDir := fs.String("config-dir", "", "config folder (default: the person's AppData or ~/.config)")
	fs.Var(&folders, "folder", "a folder to give the helper (init); repeat for more")
	var sendMedia folderFlags
	fs.Var(&sendMedia, "send-media", "a folder given with --folder whose pictures and videos may be sent to Dezent (init)")
	if err := fs.Parse(rest); err != nil {
		return err
	}
	dir := *cfgDir
	if dir == "" {
		d, err := ConfigDir()
		if err != nil {
			return err
		}
		dir = d
	}
	switch cmd {
	case "version":
		fmt.Println(version)
		return nil
	case "init":
		addr := *listen
		if addr == "" {
			addr = defaultListen
		}
		c, err := runInit(dir, folders, sendMedia, addr)
		if err != nil {
			return err
		}
		fmt.Printf("Config written to %s\n\n", configFile(dir))
		fmt.Printf("Address: http://%s/mcp\n", addr)
		fmt.Printf("Key:     %s\n\n", c.Key)
		fmt.Println("The key is shown once. In Dezent, connect the app \"Files on a computer\" with that address and key.")
		fmt.Println("Folders:")
		for _, f := range c.Folders {
			fmt.Printf("  %s\n", f.Name)
		}
		return nil
	case "folders":
		c, err := LoadConfig(configFile(dir))
		if err != nil {
			return err
		}
		for _, f := range c.Folders {
			media := "off"
			if f.Options.SendMedia {
				media = "on"
			}
			fmt.Printf("%-20s media %-4s %s\n", f.Name, media, f.Path)
		}
		return nil
	case "serve":
		c, err := LoadConfig(configFile(dir))
		if err != nil {
			return err
		}
		addr := *listen
		if addr == "" {
			addr = c.Listen
		}
		if addr == "" {
			addr = defaultListen
		}
		if !IsLoopback(addr) {
			fmt.Fprintf(os.Stderr, "WARNING: listening on %s, which others on the network can reach. There is no TLS here: use a private network or a TLS proxy.\n", addr)
		}
		if len(c.AllowedHosts) > 0 {
			fmt.Fprintf(os.Stderr, "WARNING: allowed_hosts is set, so the Host check of the MCP SDK is off and %v are the only names accepted.\n", c.AllowedHosts)
		}
		places, err := openPlaces(c)
		if err != nil {
			return err
		}
		defer closePlaces(places)
		svc := NewService(dir, places)
		ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
		defer stop()
		fmt.Fprintf(os.Stderr, "dezent-files %s listening on http://%s/mcp\n", version, addr)
		return Serve(ctx, addr, Handler(svc, c.Key, c.AllowedHosts))
	}
	return fmt.Errorf("unknown command %q", cmd)
}
