// MK Chess para Windows: un solo .exe con toda la página adentro (motor, rivales y ejercicios).
// Abre un servidor que solo se ve desde esta misma computadora y muestra el juego en una ventana
// propia de Edge (viene con Windows). No instala nada y no necesita internet.
// Se arma con windows/armar.sh.
package main

import (
	"embed"
	"io"
	"io/fs"
	"mime"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"time"
)

//go:embed all:sitio
var archivos embed.FS

// Puerto fijo: el navegador guarda las partidas por dirección, si cambiara no se verían.
const direccion = "127.0.0.1:47613"
const saludo = "mkchess-windows"

func navegador() string {
	for _, v := range []string{"ProgramFiles(x86)", "ProgramFiles", "LocalAppData"} {
		for _, r := range []string{`Microsoft\Edge\Application\msedge.exe`, `Google\Chrome\Application\chrome.exe`} {
			if d := os.Getenv(v); d != "" {
				if f := filepath.Join(d, r); existe(f) {
					return f
				}
			}
		}
	}
	return ""
}

func existe(f string) bool { _, err := os.Stat(f); return err == nil }

// abre la ventana; devuelve false si no se puede saber cuándo la cierran
func ventana(url string) bool {
	inicio := time.Now()
	if nav := navegador(); nav != "" {
		perfil := filepath.Join(os.Getenv("LocalAppData"), "MKChess")
		if exec.Command(nav, "--app="+url, "--user-data-dir="+perfil, "--no-first-run",
			"--no-default-browser-check", "--disable-background-mode", "--start-maximized").Run() == nil {
			return time.Since(inicio) > 5*time.Second
		}
	}
	exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Run()
	return false
}

func yaAbierto() bool {
	c := http.Client{Timeout: 2 * time.Second}
	r, err := c.Get("http://" + direccion + "/_mkchess")
	if err != nil {
		return false
	}
	defer r.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(r.Body, 100))
	return string(b) == saludo
}

func main() {
	// los tipos van a mano: en Windows salen del registro y a veces están mal
	for ext, t := range map[string]string{".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
		".css": "text/css; charset=utf-8", ".json": "application/json", ".wasm": "application/wasm", ".svg": "image/svg+xml",
		".png": "image/png", ".txt": "text/plain; charset=utf-8", ".webmanifest": "application/manifest+json"} {
		mime.AddExtensionType(ext, t)
	}
	sitio, err := fs.Sub(archivos, "sitio")
	if err != nil {
		panic(err)
	}
	l, err := net.Listen("tcp", direccion)
	if err != nil {
		if yaAbierto() { // segundo doble clic: otra ventana del mismo juego
			ventana("http://" + direccion + "/")
			return
		}
		if l, err = net.Listen("tcp", "127.0.0.1:0"); err != nil {
			panic(err)
		}
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/_mkchess", func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, saludo) })
	estatico := http.FileServerFS(sitio)
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-cache")
		estatico.ServeHTTP(w, r)
	})
	go http.Serve(l, mux)
	if !ventana("http://" + l.Addr().String() + "/") {
		select {} // no se sabe cuándo cierran la ventana: queda prendido hasta apagar la computadora
	}
}
