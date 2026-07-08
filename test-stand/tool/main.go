// standtool — швейцарский нож герметичного тестового стенда Лампы.
//
// Режимы:
//
//	standtool gen   -dir /fixtures
//	    генерирует тестовые видео (ffmpeg testsrc2+sine), собирает .torrent
//	    для каждого релиза и пишет manifest.json. Идемпотентен: если
//	    manifest.json уже есть — ничего не делает.
//
//	standtool serve -dir /fixtures -ip 172.28.0.50 -spec /searches.json
//	    в одном процессе: сидер (anacrolix/torrent, без DHT), мини-HTTP-трекер
//	    (/announce, compact peers → сам сидер) и fake-indexer с JacRed-протоколом
//	    (GET /api/v1.0/torrents?search=…) на фикстурах из searches.json.
//	    Магниты содержат и tr= (трекер), и x.pe= (прямой адрес пира).
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/anacrolix/torrent"
	"github.com/anacrolix/torrent/bencode"
	"github.com/anacrolix/torrent/metainfo"
)

type manifestEntry struct {
	Name     string `json:"name"`     // имя релиза = имя файла/папки и .torrent
	InfoHash string `json:"infohash"` // hex, lower
	Size     int64  `json:"size"`
	Torrent  string `json:"torrent"` // имя .torrent-файла в -dir
}

func main() {
	log.SetFlags(log.LstdFlags)
	if len(os.Args) < 2 {
		log.Fatal("usage: standtool gen|serve [flags]")
	}
	switch os.Args[1] {
	case "gen":
		genCmd(os.Args[2:])
	case "serve":
		serveCmd(os.Args[2:])
	default:
		log.Fatalf("unknown mode %q", os.Args[1])
	}
}

// ---------------------------------------------------------------- gen

func genCmd(args []string) {
	fs := flag.NewFlagSet("gen", flag.ExitOnError)
	dir := fs.String("dir", "/fixtures", "куда класть файлы/торренты/манифест")
	_ = fs.Parse(args)

	manifestPath := filepath.Join(*dir, "manifest.json")
	if _, err := os.Stat(manifestPath); err == nil {
		log.Printf("gen: %s уже существует — пропускаю (идемпотентность)", manifestPath)
		return
	}
	if err := os.MkdirAll(*dir, 0o755); err != nil {
		log.Fatal(err)
	}

	// Релизы стенда. Размеры маленькие (десятки МБ), чтобы генерация и
	// прогон были быстрыми; преload-гейт при этом обязан корректно
	// клампиться к размеру файла (файлы < 96МБ окна — сам по себе тест).
	type job struct {
		name  string   // имя релиза (файл .mkv или папка)
		build func(base string) error
	}
	jobs := []job{
		{"Stand.Movie.2026.WEB-DL.1080p.mkv", func(p string) error {
			return ffmpegVideo(p, 40, 2500)
		}},
		{"Stand.Movie.2026.BDRemux.2160p.mkv", func(p string) error {
			return ffmpegVideo(p, 40, 5000)
		}},
		{"Stand.Anime.S01.WEB-DL.1080p.RUS.ext", func(p string) error {
			if err := os.MkdirAll(filepath.Join(p, "RUS Sound", "TestDub"), 0o755); err != nil {
				return err
			}
			if err := ffmpegVideo(filepath.Join(p, "Stand Anime S01E01.mkv"), 30, 2000); err != nil {
				return err
			}
			return ffmpegAudio(filepath.Join(p, "RUS Sound", "TestDub", "Stand Anime S01E01.mka"), 30)
		}},
		{"Stand.Series.S01E01-02.WEB-DL.1080p", func(p string) error {
			if err := os.MkdirAll(p, 0o755); err != nil {
				return err
			}
			if err := ffmpegVideo(filepath.Join(p, "Stand Series S01E01.mkv"), 20, 2000); err != nil {
				return err
			}
			return ffmpegVideo(filepath.Join(p, "Stand Series S01E02.mkv"), 20, 2000)
		}},
	}

	var manifest []manifestEntry
	for _, j := range jobs {
		full := filepath.Join(*dir, j.name)
		log.Printf("gen: %s", j.name)
		if err := j.build(full); err != nil {
			log.Fatalf("gen %s: %v", j.name, err)
		}
		entry, err := buildTorrent(*dir, j.name)
		if err != nil {
			log.Fatalf("torrent %s: %v", j.name, err)
		}
		manifest = append(manifest, entry)
	}

	data, _ := json.MarshalIndent(manifest, "", "  ")
	if err := os.WriteFile(manifestPath, data, 0o644); err != nil {
		log.Fatal(err)
	}
	log.Printf("gen: готово, %d релизов → %s", len(manifest), manifestPath)
}

func ffmpegVideo(path string, durSec, kbps int) error {
	return runFFmpeg(
		"-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=25",
		"-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100",
		"-t", strconv.Itoa(durSec),
		"-c:v", "libx264", "-preset", "veryfast", "-b:v", fmt.Sprintf("%dk", kbps),
		"-c:a", "aac", "-shortest", path,
	)
}

func ffmpegAudio(path string, durSec int) error {
	return runFFmpeg(
		"-f", "lavfi", "-i", "sine=frequency=880:sample_rate=44100",
		"-t", strconv.Itoa(durSec), "-c:a", "aac", path,
	)
}

func runFFmpeg(args ...string) error {
	cmd := exec.Command("ffmpeg", append([]string{"-y", "-loglevel", "error"}, args...)...)
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	return cmd.Run()
}

func buildTorrent(dir, name string) (manifestEntry, error) {
	info := metainfo.Info{PieceLength: 256 << 10}
	if err := info.BuildFromFilePath(filepath.Join(dir, name)); err != nil {
		return manifestEntry{}, err
	}
	infoBytes, err := bencode.Marshal(info)
	if err != nil {
		return manifestEntry{}, err
	}
	mi := metainfo.MetaInfo{InfoBytes: infoBytes}
	torrentName := name + ".torrent"
	f, err := os.Create(filepath.Join(dir, torrentName))
	if err != nil {
		return manifestEntry{}, err
	}
	defer f.Close()
	if err := mi.Write(f); err != nil {
		return manifestEntry{}, err
	}
	return manifestEntry{
		Name:     name,
		InfoHash: mi.HashInfoBytes().HexString(),
		Size:     info.TotalLength(),
		Torrent:  torrentName,
	}, nil
}

// ---------------------------------------------------------------- serve

type specResult struct {
	// Ссылка на релиз из manifest.json — магнит/размер берутся оттуда.
	Torrent string `json:"torrent"`
	// Либо литеральные значения (для «мёртвых» фикстур без сидера).
	Magnet string `json:"magnet"`
	Size   int64  `json:"size"`

	Title      string `json:"title"`
	Sid        int    `json:"sid"`
	Pir        int    `json:"pir"`
	CreateTime string `json:"createTime"`
}

type specEntry struct {
	Match   string       `json:"match"` // подстрока запроса (lower-case)
	Results []specResult `json:"results"`
}

type jacredItem struct {
	Tracker    string `json:"tracker"`
	Title      string `json:"title"`
	Size       int64  `json:"size"`
	Sid        int    `json:"sid"`
	Pir        int    `json:"pir"`
	Magnet     string `json:"magnet"`
	CreateTime string `json:"createTime"`
}

func serveCmd(args []string) {
	fs := flag.NewFlagSet("serve", flag.ExitOnError)
	dir := fs.String("dir", "/fixtures", "каталог с файлами/торрентами/манифестом")
	ip := fs.String("ip", "172.28.0.50", "IP этого контейнера (для магнитов/трекера)")
	peerPort := fs.Int("peer-port", 42069, "порт сидера (BitTorrent)")
	trackerPort := fs.Int("tracker-port", 7070, "порт мини-трекера")
	indexerPort := fs.Int("indexer-port", 9119, "порт fake-indexer (JacRed)")
	specPath := fs.String("spec", "/searches.json", "фикстуры выдачи поиска")
	_ = fs.Parse(args)

	manifest := readManifest(filepath.Join(*dir, "manifest.json"))
	byName := map[string]manifestEntry{}
	for _, e := range manifest {
		byName[e.Name] = e
	}

	var spec []specEntry
	specData, err := os.ReadFile(*specPath)
	if err != nil {
		log.Fatalf("spec: %v", err)
	}
	if err := json.Unmarshal(specData, &spec); err != nil {
		log.Fatalf("spec parse: %v", err)
	}

	// --- сидер
	cfg := torrent.NewDefaultClientConfig()
	cfg.DataDir = *dir
	cfg.Seed = true
	cfg.NoDHT = true
	cfg.ListenPort = *peerPort
	cl, err := torrent.NewClient(cfg)
	if err != nil {
		log.Fatalf("seeder: %v", err)
	}
	for _, e := range manifest {
		mi, err := metainfo.LoadFromFile(filepath.Join(*dir, e.Torrent))
		if err != nil {
			log.Fatalf("seeder %s: %v", e.Name, err)
		}
		t, err := cl.AddTorrent(mi)
		if err != nil {
			log.Fatalf("seeder add %s: %v", e.Name, err)
		}
		<-t.GotInfo()
		t.VerifyData() // разметить куски как готовые (файлы уже на диске)
		log.Printf("seeder: %s (%s, %d байт) готов", e.Name, e.InfoHash, e.Size)
	}

	// --- мини-трекер: на любой announce отвечаем одним пиром — сидером.
	trackerMux := http.NewServeMux()
	trackerMux.HandleFunc("/announce", func(w http.ResponseWriter, _ *http.Request) {
		ip4 := net.ParseIP(*ip).To4()
		peer := append(ip4, byte(*peerPort>>8), byte(*peerPort&0xff))
		w.Header().Set("Content-Type", "text/plain")
		fmt.Fprintf(w, "d8:completei1e10:incompletei0e8:intervali60e5:peers6:%se", peer)
	})
	go func() {
		log.Printf("tracker: :%d/announce", *trackerPort)
		log.Fatal(http.ListenAndServe(fmt.Sprintf(":%d", *trackerPort), trackerMux))
	}()

	// --- fake-indexer (JacRed-протокол)
	trackerURL := fmt.Sprintf("http://%s:%d/announce", *ip, *trackerPort)
	peerAddr := fmt.Sprintf("%s:%d", *ip, *peerPort)

	buildMagnet := func(e manifestEntry) string {
		v := url.Values{}
		v.Set("dn", e.Name)
		v.Add("tr", trackerURL)
		v.Add("x.pe", peerAddr)
		return "magnet:?xt=urn:btih:" + e.InfoHash + "&" + v.Encode()
	}

	indexerMux := http.NewServeMux()
	indexerMux.HandleFunc("/healthz", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte("ok"))
	})
	indexerMux.HandleFunc("/api/v1.0/torrents", func(w http.ResponseWriter, r *http.Request) {
		q := strings.ToLower(r.URL.Query().Get("search"))
		items := []jacredItem{} // всегда массив, как у настоящего JacRed
		for _, entry := range spec {
			if entry.Match != "" && !strings.Contains(q, entry.Match) {
				continue
			}
			for _, res := range entry.Results {
				item := jacredItem{
					Tracker:    "stand",
					Title:      res.Title,
					Size:       res.Size,
					Sid:        res.Sid,
					Pir:        res.Pir,
					Magnet:     res.Magnet,
					CreateTime: res.CreateTime,
				}
				if res.Torrent != "" {
					e, ok := byName[res.Torrent]
					if !ok {
						log.Printf("indexer: релиз %q не найден в манифесте", res.Torrent)
						continue
					}
					item.Magnet = buildMagnet(e)
					item.Size = e.Size
				}
				items = append(items, item)
			}
		}
		log.Printf("indexer: search=%q → %d", q, len(items))
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(items)
	})
	log.Printf("indexer: :%d/api/v1.0/torrents", *indexerPort)
	log.Fatal(http.ListenAndServe(fmt.Sprintf(":%d", *indexerPort), indexerMux))
}

func readManifest(path string) []manifestEntry {
	data, err := os.ReadFile(path)
	if err != nil {
		log.Fatalf("manifest: %v (сначала запусти standtool gen)", err)
	}
	var m []manifestEntry
	if err := json.Unmarshal(data, &m); err != nil {
		log.Fatalf("manifest parse: %v", err)
	}
	return m
}
