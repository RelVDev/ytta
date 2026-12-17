# Form Helper

Ekstensi WebExtension untuk Firefox Android dan Chromium yang menampilkan saran jawaban di Google Forms dan halaman pengerjaan kuis HEBAT Universitas Airlangga. Secara default, ekstensi hanya menampilkan saran dan tidak mengubah jawaban. Pengisian langsung hanya berjalan bila pengguna menyalakannya sendiri: **Isi langsung** di Google Forms (pilihan ganda, kotak centang, dropdown, isian singkat, esai/paragraf, dll.) dan **Langsung Jawab** di HEBAT (pilihan ganda, checkbox, dropdown tunggal, isian singkat/angka, esai).

## Alur

1. Tombol kecil muncul pada pertanyaan Google Forms atau Moodle HEBAT (`/mod/quiz/attempt.php`).
2. Ekstensi mengirim soal ke API Vercel.
3. API memakai model utama yang dipilih: Harbor, Groq GPT-OSS 120B, atau DeepSeek API. Jika GPT-OSS atau DeepSeek dipilih, Harbor menjadi fallback berikutnya. Gemini dapat menjadi fallback terakhir dan bisa dinonaktifkan.
4. API memvalidasi respons dan mengembalikan saran terstruktur.

Di Google Forms, pengaturan dan pemindaian dibuka dari menu **Bantuan dan masukan**. Pemindai mengamati perubahan halaman/section sehingga tombol soal dipasang kembali setelah pengguna menekan **Berikutnya** atau **Kembali**. Di halaman HEBAT mana pun di `/mod/quiz/*`, shortcut **Alt+Shift+O** membuka pengaturan; tautan pengaturan juga tersedia di popover footer Moodle. Shortcut **Alt+Shift+M** membuka pemilih model ringkas di Google Forms maupun HEBAT; shortcut ini tetap aktif saat fokus berada di kolom jawaban. Dua shortcut langsung mengganti model tanpa membuka popup: **Alt+Shift+H** = Harbor Claude Haiku 5.5, **Alt+Shift+D** = DeepSeek V4.1 Flash (`deepseek-flash`). Setelah terganti, muncul notifikasi kecil di kiri bawah berisi ✓ dan nama model. Kombinasi Alt+Shift+O/M/H/D dicadangkan, jadi tidak bisa dipakai sebagai shortcut pembahasan; shortcut pembahasan lama yang bentrok otomatis memakai Alt+Shift+P. Bila panel pengaturan sedang terbuka, pilihan model di panel ikut diperbarui. Selama ✦ memproses, ikon putar kecil dan tombol × (warna teks soal) tampil di kiri ✦ tanpa menggeser posisinya; × membatalkan permintaan. Tidak ada lagi panel "Masih memproses…". Di HEBAT, opsi **Ganti model** juga tersedia di popover footer. Pilih provider jawaban (Harbor, GPT-OSS, atau DeepSeek), model Harbor, model DeepSeek, dan model Gemini cadangan lalu simpan. Popup memakai warna Google Forms atau tema Moodle HEBAT sesuai halaman. Pada halaman pengerjaan kuis (`attempt.php`), popover footer menyediakan **Muat soal halaman ini** dan tombol **Form Helper** tetap tersedia. Pemindaian soal hanya berjalan di halaman attempt dan dipasang ulang setelah navigasi halaman Moodle. Parser HEBAT membaca pilihan ganda, checkbox, dropdown, jawaban singkat, dan essay Moodle; Google Forms memakai kolom paragraf sebagai mode essay. Saran essay mempertahankan jawaban lengkap tanpa batas tiga kalimat; secara default hanya ditampilkan untuk ditinjau atau disalin, dan hanya diisikan ke soal apabila mode pengisian langsung platform itu diaktifkan secara manual oleh pengguna. Cara gambar HEBAT dibaca dijelaskan di bagian **Gambar di HEBAT**.

### Gambar di HEBAT

Sebelumnya gambar soal HEBAT hanya dicoba disalin lewat canvas, lalu `fetch` biasa dari content script. Di Firefox (target utama), `fetch` content script berjalan dengan principal ekstensi sehingga permintaan ke `pluginfile.php` diperlakukan lintas-origin dan gagal, dan gambar `loading="lazy"` di luar layar belum termuat sehingga canvas kosong. Akibatnya gambar dibuang dan model menjawab tanpa gambar. Sekarang setiap gambar soal/opsi melewati beberapa jalur berurutan, dan berhenti di jalur pertama yang berhasil:

1. Gambar lazy diminta dimuat (`loading="eager"`) lalu ditunggu sampai siap.
2. Elemen `<img>` yang sudah dirender disalin lewat canvas (same-origin).
3. Diunduh ulang dari konteks halaman: `content.fetch` di Firefox (membawa cookie sesi Moodle seperti halaman), lalu `fetch` ber-cookie.
4. Background mengunduh lewat izin host `https://hebat.elearning.unair.ac.id/*` (baru di manifest) dengan cookie pengguna, bebas dari CORS/CSP halaman (pesan `FETCH_IMAGE`). Respons yang bukan gambar, mis. halaman login saat sesi habis, ditolak.
5. Gambar dari host eksternal publik dikirim sebagai URL agar diambil server.

Gambar besar dikompres lewat canvas agar total muat ±1,8 MB. Batas gambar HEBAT kini 6 per soal (1 gambar soal + 5 opsi bergambar), sama dengan server; sebelumnya 4, sehingga opsi bergambar terakhir terpotong. Bila semua jalur gagal, gambar dilewati dan ditandai `IMAGE_UNAVAILABLE`. Di mode Langsung Jawab, labelnya juga diberi tanda ` · tanpa gambar`.

Batas yang diketahui: bila Moodle memakai object storage (mis. `tool_objectfs`) yang me-redirect `pluginfile.php` ke host S3/CDN, gambar hanya terbaca jika host tujuan mengirim header CORS. Background menerima redirect HEBAT ke host https mana pun, tetapi browser tetap memblokir pembacaan respons lintas-origin tanpa CORS. Kasus seperti ini ditandai `IMAGE_UNAVAILABLE` dan tidak dijawab diam-diam tanpa gambar.

### Gambar di Google Forms

Gambar soal dan gambar opsi Google Forms diambil dengan urutan: (1) salin elemen `<img>` yang sudah dimuat lewat canvas (gambar `docs.google.com/forms-images-rt/` berasal dari origin yang sama), (2) `fetch` dari halaman (CDN gambar Google mengizinkan origin `docs.google.com` lewat CORS), (3) background mengunduh URL gambar bila izin host tersedia, (4) server Vercel mengunduh URL gambar (mengirim `User-Agent`/`Accept`; tanpa header itu Google mengalihkan ke URL yang selalu membalas HTTP 400). Total gambar inline dibatasi ±1,8 MB (konten) / 2,4 MB (background) agar payload tidak melewati 3,5 MB; kelebihannya dikirim sebagai URL saja. Gambar opsi di DOM Google berada di `<label>` sebagai saudara `[role=radio]`, bukan di dalamnya; parser mengaitkannya ke opsi yang benar dan tidak lagi menganggapnya gambar soal.

### Isi langsung ke Google Forms (opsional, manual)

Secara default ekstensi hanya menampilkan saran. Pengguna dapat menyalakan **Isi langsung** sendiri lewat checkbox *Isi jawaban langsung ke Google Forms* di **Pengaturan Form Helper** atau item menu **Isi langsung: ON/OFF** pada menu **Bantuan dan masukan** Google Forms. Saat aktif, panel saran **tidak dibuka**: jawaban langsung dimasukkan ke kontrol soal dan hanya muncul teks abu-abu kecil di samping jawaban, misalnya `90% / DB` (keyakinan model; `DB` bila Mode DB cocok dengan AI, selain itu `NON-DB`), yang hilang sendiri setelah 5 detik. Bila pengisian gagal, panel saran tetap dibuka dengan alasan gagalnya dan tombol **Isi ke form** untuk mencoba lagi.

Tipe yang diisi: pilihan ganda, kotak centang (himpunan persis sesuai saran), dropdown, isian singkat, paragraf/esai (paragraf dipertahankan), skala linier, kisi pilihan ganda/kotak centang, tanggal, dan waktu. Batasan yang disengaja: pengaturan ini tidak berlaku di HEBAT (HEBAT punya pengaturan sendiri, **Langsung Jawab**), opsi *Lainnya/Other* tidak diisi otomatis, unggah file tidak didukung, dan ekstensi tidak pernah menekan **Berikutnya**/**Kembali**/**Kirim**. Saat mode ini aktif, pembahasan tidak diminta ke model karena panel tidak ditampilkan. Pengisian diverifikasi dengan membaca ulang keadaan kontrol (mis. `aria-checked`), sehingga status yang tampil mencerminkan hasil sebenarnya. Periksa jawaban sebelum mengirim form dan gunakan sesuai aturan penyelenggara.

### Langsung Jawab di HEBAT (opsional, manual)

Mirip **Isi langsung** di Google Forms. Nyalakan lewat checkbox *Langsung Jawab (HEBAT)* di **Pengaturan Form Helper** (Alt+Shift+O) atau tombol **Langsung Jawab: ON/OFF** di popover footer (?) HEBAT. Pengaturan `hebatDirectAnswer` ini default mati dan terpisah dari `directFill` milik Google Forms. Menyimpan pengaturan dari satu platform tidak mengubah mode platform lain.

Saat aktif, menekan ✦ akan:

- meminta jawaban **tanpa pembahasan**, meski Mode Pembahasan menyala, sehingga lebih cepat dan hemat token;
- langsung memilih atau mengisi jawaban di soal: radio/checkbox lewat `click()` sehingga event bawaan Moodle (autosave, *Clear my choice*) tetap berjalan, dropdown tunggal lewat `value` + `change`, isian singkat/angka (angka diambil dari teks, koma menjadi titik), dan esai ke textarea serta editor Atto/TinyMCE;
- tidak membuka panel apa pun. Hanya muncul teks abu-abu kecil di samping jawaban terpilih, misalnya `90% / DB` (keyakinan model; `DB` bila Mode DB cocok dengan AI, selain itu `NON-DB`), yang hilang sendiri setelah 5 detik.

Bila pengisian gagal (opsi tidak ditemukan, soal terkunci, lebih dari satu dropdown), panel tampil dengan alasannya dan tombol **Isi jawaban**. Ekstensi tidak pernah menekan **Next page**/**Finish attempt** dan tidak mengirim `processattempt.php`.

Pada HEBAT, ikon klip pada tiap soal dapat melampirkan maksimal dua file lokal berukuran 500 KB per file dalam format PDF, TXT, MD, atau CSV. Lampiran hanya diproses dengan model Harbor Claude Haiku 5.5. File dipilih dari perangkat lewat pemilih file browser; ekstensi tidak mengunduh lampiran dari Moodle. Sebelum aktif, panel meminta persetujuan pengiriman teks, gambar, dan file yang dipilih ke Vercel/provider.

## Model

Harbor:

Daftar ini mengikuti allowlist di `lib/constants.js` (sumber kebenaran; ID di luar daftar ditolak API):

- `deepseek-v4.1-flash` (default)
- `deepseek-v4.1-flash-1017`
- `muse-ember`
- `minimax-m3.1-flash`
- `glm-5.3-flash`
- `gpt-6-luna`
- `qwen3.8-flash`
- `claude-haiku-5.5` (teks, gambar, PDF, dan file teks melalui endpoint Messages Harbor)

Jika sebuah model Harbor menolak bagian gambar (HTTP 400/413/415/422), API tidak lagi menggagalkan permintaan: ia mencoba Gemini (bila aktif) dengan gambar, lalu terakhir Harbor tanpa gambar dengan peringatan `IMAGE_UNAVAILABLE`.

DeepSeek (API resmi, [api-docs.deepseek.com](https://api-docs.deepseek.com/)):

- `deepseek-flash` (default): DeepSeek-V4.1-Flash, **menerima gambar**.
- `deepseek-v4-pro`: DeepSeek-V4-Pro, teks saja. Untuk soal bergambar model ini dilewati (peringatan `DEEPSEEK_IMAGE_UNSUPPORTED`) dan Harbor/Gemini menjawab, kecuali OCR Qwen aktif.

Endpoint: `POST https://api.deepseek.com/chat/completions` (format OpenAI) dengan `response_format: json_object`. **Thinking** bisa diatur `off` / `low` (default) / `high` lewat field `thinking` + `reasoning_effort`. Thinking lebih teliti untuk soal hitungan tetapi lebih lambat. Bila DeepSeek gagal (key salah, saldo habis HTTP 402, timeout, atau JSON kosong), Harbor lalu Gemini menjadi cadangan. `deepseek-chat`/`deepseek-reasoner` sudah dihentikan DeepSeek (2026-07-24) dan tidak dipakai.

Gemini:

- `gemini-3.5-flash-lite`
- `gemini-3.6-flash`
- `gemini-3.8-flash`

Groq:

- [`qwen/qwen3.8-27b`](https://console.groq.com/docs/model/qwen/qwen3.8-27b) — OCR/transkripsi gambar, dapat dimatikan di pengaturan.
- [`openai/gpt-oss-120b`](https://console.groq.com/docs/model/openai/gpt-oss-120b) — model jawaban teks utama opsional; jika dipilih, Harbor dan lalu Gemini menjadi fallback sesuai pengaturan. Model ini tidak menerima gambar, sehingga soal gambar memerlukan OCR Qwen agar GPT-OSS bisa dipakai.

API menolak ID model di luar daftar tersebut. Model Harbor selain Claude Haiku dan Groq memakai endpoint kompatibel OpenAI `/v1/chat/completions`; Claude Haiku menggunakan endpoint Anthropic-compatible `/v1/messages` agar gambar dan PDF bisa dikirim sebagai content blocks. Gemini memakai Interactions API dengan structured output dan `store: false`. OCR Qwen menghasilkan transkripsi teks terlebih dahulu, termasuk angka, rumus, tabel, dan label diagram. `API-DOCS.txt` disertakan sebagai referensi; detail provider dilengkapi dokumentasi resmi.

## Menyiapkan API Vercel

Persyaratan: Node.js LTS dan Vercel CLI. Tidak ada SDK provider runtime; backend memakai `fetch` bawaan Node.

1. Buat proyek Vercel dari repo ini.
2. Tambahkan environment variables di pengaturan proyek Vercel:

   - `TOKENHARBOR_API_KEY` — API key Harbor.
   - `GEMINI_API_KEY` — API key Gemini AI Studio.
   - `GROQ_API_KEY` — API key Groq; dipakai bersama oleh Qwen OCR dan GPT-OSS.
   - `DEEPSEEK_API_KEY` — API key DeepSeek (platform.deepseek.com); hanya diperlukan bila provider DeepSeek dipakai.
   - `DEEPSEEK_MODEL` — opsional, default `deepseek-flash` (atau `deepseek-v4-pro`).
   - `DEEPSEEK_THINKING` — opsional, default `low` (`off` / `low` / `high`).
   - `CLIENT_TOKEN` — token acak yang digunakan ekstensi untuk mengakses API.
   - `HARBOR_MODEL` — opsional, default `deepseek-v4.1-flash`.
   - `GEMINI_MODEL` — opsional, default `gemini-3.8-flash`.
   - `GROQ_OCR_MODEL` — opsional, default `qwen/qwen3.8-27b`.
   - `GROQ_ANSWER_MODEL` — opsional, default `openai/gpt-oss-120b`.
   - `GEMINI_THINKING_BUDGET` — opsional, `0` memilih thinking minimal; nilai positif memilih level rendah.
   - `RATE_LIMIT_PER_MIN` — opsional, default 20 permintaan per menit untuk tiap IP dan token.
   - `ALLOWED_ORIGINS` — opsional, daftar origin dipisahkan koma untuk pemanggilan browser biasa.
   - `UPSTASH_REDIS_REST_URL` dan `UPSTASH_REDIS_REST_TOKEN` — opsional, rate limit bersama antar instance.

   Jangan taruh provider key di source, ekstensi, `.env.example`, atau log. Nilai lokal yang sensitif harus tetap di file `.env` yang sudah diabaikan Git, atau masukkan langsung ke Vercel.
3. Jalankan `vercel dev` untuk uji lokal atau deploy lewat alur Vercel proyek. Setelah deploy, isi Base URL API dan `CLIENT_TOKEN` pada panel ekstensi.

`GET /api/health` memeriksa token klien dan melaporkan apakah key Harbor, Gemini, Groq, dan DeepSeek telah dikonfigurasi. Endpoint ini tidak memanggil model atau menguji kuota provider. `POST /api/answer` menerima payload soal dan pilihan model. Batas payload 3,5 MB, maksimal 6 gambar per soal (cukup untuk 5 opsi bergambar + 1 gambar soal), dan teks soal maksimal 6.000 karakter. URL gambar HTTPS dari host publik dapat digunakan; server memeriksa DNS, memblokir alamat jaringan privat, memvalidasi redirect, dan menerima hanya PNG/JPEG/GIF/WebP dalam batas ukuran. Groq mendukung hingga tiga gambar per permintaan OCR; jika ada lebih dari tiga gambar, backend memprosesnya dalam beberapa kelompok paralel.

Jika Upstash tidak dikonfigurasi, rate limit memakai memori proses serverless dan sifatnya best-effort; batas ini tidak dibagi antar instance dan dapat hilang saat instance dimulai ulang.

## Menyiapkan ekstensi

Jalankan `npm run package:extension` untuk membuat dua arsip dengan manifest yang sesuai browser:

- `form-helper-extension.zip` untuk Chrome/Chromium (background service worker).
- `form-helper-firefox.zip` untuk Firefox (background scripts/event page).

Ekstrak arsip yang sesuai, lalu muat folder hasil ekstrak lewat halaman Extensions dengan Developer mode dan **Load unpacked** di Chromium, atau `about:debugging` di Firefox desktop. Untuk Firefox Android, buat kredensial AMO API dan jalankan `npx web-ext sign --channel=unlisted --source-dir=/path/ke/folder-firefox-yang-diekstrak --api-key="$AMO_API_KEY" --api-secret="$AMO_API_SECRET"`. Hasil `.xpi` muncul di `web-ext-artifacts/`; pasang XPI yang ditandatangani melalui Firefox. Gunakan `form-helper-extension.zip` pada Chromium Android dan `form-helper-firefox.zip` pada Firefox; manifest Chromium tidak lagi memuat field khusus Firefox.

Buka **Pengaturan Form Helper** dari menu **Bantuan dan masukan** di Google Forms atau menu **Form Helper** di halaman HEBAT. Masukkan Base URL API dan token klien, pilih model, lalu setujui pemrosesan data. Di HEBAT tombol **Muat soal halaman ini** memindai halaman kuis yang sedang terbuka. Ikon bintang `type=button` hanya meminta dan menampilkan saran; secara default ekstensi tidak mengubah jawaban, dan pengisian langsung hanya berlaku bila diaktifkan secara manual oleh pengguna (Isi langsung di Google Forms, Langsung Jawab di HEBAT). Ekstensi tidak mencegat navigasi atau mengirim form kuis. Permintaan jawaban dikirim ke Vercel; log server hanya mencatat metadata permintaan. Moodle tetap dapat mencatat pemuatan halaman dan gambar normal yang dilakukan browser saat halaman kuis dibuka.

Untuk memeriksa ekstensi jalankan `npm run lint:extension`. Manifest menyediakan background event page untuk Firefox Android 142+ dan service worker untuk Chromium. Izin data Firefox mendeklarasikan `websiteContent` karena teks/gambar soal dikirim ke API setelah pengguna menekan tombol. Ikon browser khusus belum disertakan.

## Database pengetahuan (Mode DB)

Selain `fisika`, Mode DB menyediakan DB pengetahuan untuk soal belajar seputar UNAIR/FST, Surabaya, serta psikotes/penalaran/pola bilangan. Pilih lewat **Pilih Database Soal**:

| ID | Isi |
|---|---|
| `unair` | UNAIR (sejarah, lambang, kampus, fakultas, rektor/tokoh) dan FST (sejarah, prodi, konsep dasar prodi) |
| `surabaya` | Surabaya: sejarah & tokoh, tempat/lokasi (KBS, Tugu Pahlawan, Suramadu, masjid, museum, dst.), transportasi, kuliner, kecamatan, olahraga |
| `psikotes` | Rumus & konsep psikotes, penalaran logis, pola bilangan, serta **penghitung deret** |
| `pengetahuan` | Gabungan ketiganya (digabung di memori, tanpa menggandakan data di paket) |

Sumber data: halaman Wikipedia bahasa Indonesia dan `unair.ac.id`, dibaca lewat Chromium dengan jeda antar halaman. `fst.unair.ac.id` memblokir akses otomatis (WAF, HTTP 468) dan **tidak diakses**; fakta FST diambil dari halaman FST di Wikipedia/`unair.ac.id` serta ringkasan hasil pencarian web, jadi cakupan FST bisa lebih tipis dan sebagian fakta dapat usang. Fakta berpotensi usang atau bertentangan antar sumber sengaja dilewati atau diberi tahun/bentuk jawaban alternatif.

Format entri (`db-pengetahuan/*.json` → `extension/db/<id>.json` lewat `npm run build:knowledge`):

```json
{ "q": "Kapan Universitas Airlangga diresmikan oleh Presiden Soekarno?", "t": "10 November 1954",
  "x": ["10 Nopember 1954"], "alt": ["Pada tanggal berapa UNAIR diresmikan pada tahun 1954?"], "c": "sejarah" }
```

- `t` dipetakan ke opsi soal lewat kemiripan teks; `x` = bentuk jawaban lain; `alt` = parafrase pertanyaan (angka harus sama dengan `q`).
- Pencocok memakai indeks token per DB, alias singkatan (UNAIR, FST, KBS, …), stem ringan, dan penjangkaran ke opsi: soal yang diparafrasekan tetap cocok bila jawaban DB ada di antara pilihan. Soal di luar topik tidak dicocokkan.
- DB `psikotes` memiliki `series: true`: soal berisi deret ("2, 4, 8, 16, …" atau huruf "A, C, E, …") dihitung langsung oleh `extension/lib/series-solver.js` (aritmetika, geometri, Fibonacci, kuadrat/kubik/segitiga/prima/faktorial, selisih bertingkat, pola berselang-seling, suku hilang di tengah) tanpa AI. Hasilnya dibandingkan dengan jawaban AI seperti DB biasa dan hanya dipakai bila hasil hitung ada di antara opsi.
- DB hanya memberi **pembanding** (cocok / berbeda dengan jawaban AI); jawaban DB bukan jaminan benar. Periksa lagi bila pola/jawaban tampak janggal.

## Pengembangan

```sh
npm install
npm test
```

Fixture Google Forms ada di `tests/fixtures/questions.html` (markup sintetis) dan `tests/fixtures/gforms-real.html` (potongan DOM **asli** hasil render Chromium dari form uji publik: soal bergambar, opsi bergambar, dropdown, isian singkat); parser HEBAT juga diuji dengan markup lokal dan snapshot halaman `HEBAT.md`. `tests/direct-fill.test.js` menguji modul pengisian (meniru perilaku Google, termasuk dropdown yang membuat ulang elemen opsi; serta markup Moodle 4.x asli dari `HEBAT.md`) dan alur lengkap bintang → saran → isi langsung / Langsung Jawab, termasuk bahwa HEBAT tidak diisi saat Langsung Jawab mati. `tests/background.test.js` menguji unduhan gambar HEBAT di background, dan `tests/api.test.js` menguji jalur DeepSeek beserta cadangannya. Test unit memakai provider palsu dan tidak memanggil layanan eksternal.

Pengujian end-to-end di browser sungguhan (Chromium + Playwright, tidak menjadi dependency repo) dilakukan terhadap form uji publik: isian teks, dropdown, radio pada soal bergambar dan seluruh 40 soal halaman 2 diisi lewat ekstensi lalu diverifikasi lewat `FormData` milik Google.

### Batas yang belum diverifikasi pada form Google sungguhan

Form uji hanya memuat isian singkat, dropdown, dan pilihan ganda (termasuk gambar soal/opsi). Logika untuk kotak centang, paragraf, skala linier, kisi, tanggal, dan waktu (kolom Jam/Menit + AM/PM) ditulis dari struktur role/aria Google yang diketahui dan diuji hanya pada markup sintetis. Bila Google memakai pola berbeda, status panel akan menampilkan `⚠ ... gagal diisi` (bukan sukses palsu); laporkan DOM-nya agar selector diperbaiki.

## Batas penggunaan

Gunakan sesuai aturan dosen/penyelenggara ujian. Tidak ada fitur penyamaran atau anti-deteksi. Secara default ekstensi hanya menampilkan saran; pengisian langsung (Isi langsung di Google Forms, Langsung Jawab di HEBAT) hanya berjalan jika diaktifkan secara manual oleh pengguna, dan tidak pernah menekan tombol navigasi/kirim. Log API hanya menyimpan metadata tipe soal, provider, status, latensi, dan kode error; isi pertanyaan dan gambar tidak dicatat.
