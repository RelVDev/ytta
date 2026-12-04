# Form Helper

Ekstensi WebExtension untuk Firefox Android dan Chromium yang menampilkan saran jawaban di Google Forms dan halaman pengerjaan kuis HEBAT Universitas Airlangga. Secara default, ekstensi hanya menampilkan saran dan tidak mengubah jawaban; pengisian input langsung di Google Forms (pilihan ganda, kotak centang, dropdown, isian singkat, maupun esai/paragraf) hanya diperbolehkan saat diaktifkan secara manual oleh pengguna, sedangkan pada HEBAT ekstensi tetap hanya menampilkan saran.

## Alur

1. Tombol kecil muncul pada pertanyaan Google Forms atau Moodle HEBAT (`/mod/quiz/attempt.php`).
2. Ekstensi mengirim soal ke API Vercel.
3. API memakai model utama yang dipilih: Harbor atau Groq GPT-OSS 120B. Jika GPT-OSS dipilih, Harbor menjadi fallback berikutnya. Gemini dapat menjadi fallback terakhir dan bisa dinonaktifkan.
4. API memvalidasi respons dan mengembalikan saran terstruktur.

Di Google Forms, pengaturan dan pemindaian dibuka dari menu **Bantuan dan masukan**. Pemindai mengamati perubahan halaman/section sehingga tombol soal dipasang kembali setelah pengguna menekan **Berikutnya** atau **Kembali**. Di halaman HEBAT mana pun di `/mod/quiz/*`, shortcut **Alt+Shift+O** membuka pengaturan; tautan pengaturan juga tersedia di popover footer Moodle. Shortcut **Alt+Shift+M** membuka pemilih model ringkas di Google Forms maupun HEBAT; shortcut ini tetap aktif saat fokus berada di kolom jawaban. Di HEBAT, opsi **Ganti model** juga tersedia di popover footer. Pilih provider jawaban, model Harbor, dan model Gemini cadangan lalu simpan. Popup memakai warna Google Forms atau tema Moodle HEBAT sesuai halaman. Pada halaman pengerjaan kuis (`attempt.php`), popover footer menyediakan **Muat soal halaman ini** dan tombol **Form Helper** tetap tersedia. Pemindaian soal hanya berjalan di halaman attempt dan dipasang ulang setelah navigasi halaman Moodle. Parser HEBAT membaca pilihan ganda, checkbox, dropdown, jawaban singkat, dan essay Moodle; Google Forms memakai kolom paragraf sebagai mode essay. Saran essay mempertahankan jawaban lengkap tanpa batas tiga kalimat; secara default hanya ditampilkan untuk ditinjau atau disalin, dan pada Google Forms hanya dapat diisikan ke form apabila mode pengisian langsung diaktifkan secara manual oleh pengguna. Gambar hanya disalin dari elemen same-origin yang sudah dimuat di halaman melalui canvas; ekstensi tidak mengambil ulang URL `pluginfile.php`. Jika pembacaan lokal gagal, gambar dilewati dan ditandai agar hasil tidak dianggap pasti.

### Gambar di Google Forms

Gambar soal dan gambar opsi Google Forms diambil dengan urutan: (1) salin elemen `<img>` yang sudah dimuat lewat canvas (gambar `docs.google.com/forms-images-rt/` berasal dari origin yang sama), (2) `fetch` dari halaman (CDN gambar Google mengizinkan origin `docs.google.com` lewat CORS), (3) background mengunduh URL gambar bila izin host tersedia, (4) server Vercel mengunduh URL gambar (mengirim `User-Agent`/`Accept`; tanpa header itu Google mengalihkan ke URL yang selalu membalas HTTP 400). Total gambar inline dibatasi ±1,8 MB (konten) / 2,4 MB (background) agar payload tidak melewati 3,5 MB; kelebihannya dikirim sebagai URL saja. Gambar opsi di DOM Google berada di `<label>` sebagai saudara `[role=radio]`, bukan di dalamnya; parser mengaitkannya ke opsi yang benar dan tidak lagi menganggapnya gambar soal.

### Isi langsung ke Google Forms (opsional, manual)

Secara default ekstensi hanya menampilkan saran. Pengguna dapat menyalakan **Isi langsung** sendiri lewat checkbox *Isi jawaban langsung ke Google Forms* di **Pengaturan Form Helper** atau item menu **Isi langsung: ON/OFF** pada menu **Bantuan dan masukan** Google Forms. Saat aktif, panel saran **tidak dibuka**: jawaban langsung dimasukkan ke kontrol soal dan hanya muncul teks abu-abu kecil di samping jawaban, misalnya `90% / DB` (keyakinan model; `DB` bila Mode DB cocok dengan AI, selain itu `NON-DB`), yang hilang sendiri setelah 5 detik. Bila pengisian gagal, panel saran tetap dibuka dengan alasan gagalnya dan tombol **Isi ke form** untuk mencoba lagi.

Tipe yang diisi: pilihan ganda, kotak centang (himpunan persis sesuai saran), dropdown, isian singkat, paragraf/esai (paragraf dipertahankan), skala linier, kisi pilihan ganda/kotak centang, tanggal, dan waktu. Batasan yang disengaja: tidak berlaku di HEBAT (dicegah di tiga lapis: alur utama, `runDirectFill`, dan modul `25-fill.js`), opsi *Lainnya/Other* tidak diisi otomatis, unggah file tidak didukung, dan ekstensi tidak pernah menekan **Berikutnya**/**Kembali**/**Kirim**. Pengisian diverifikasi dengan membaca ulang keadaan kontrol (mis. `aria-checked`), sehingga status yang tampil mencerminkan hasil sebenarnya. Periksa jawaban sebelum mengirim form dan gunakan sesuai aturan penyelenggara.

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

`GET /api/health` memeriksa token klien dan melaporkan apakah key Harbor, Gemini, dan Groq telah dikonfigurasi. Endpoint ini tidak memanggil model atau menguji kuota provider. `POST /api/answer` menerima payload soal dan pilihan model. Batas payload 3,5 MB, maksimal 6 gambar per soal (cukup untuk 5 opsi bergambar + 1 gambar soal), dan teks soal maksimal 6.000 karakter. URL gambar HTTPS dari host publik dapat digunakan; server memeriksa DNS, memblokir alamat jaringan privat, memvalidasi redirect, dan menerima hanya PNG/JPEG/GIF/WebP dalam batas ukuran. Groq mendukung hingga tiga gambar per permintaan OCR; jika ada lebih dari tiga gambar, backend memprosesnya dalam beberapa kelompok paralel.

Jika Upstash tidak dikonfigurasi, rate limit memakai memori proses serverless dan sifatnya best-effort; batas ini tidak dibagi antar instance dan dapat hilang saat instance dimulai ulang.

## Menyiapkan ekstensi

Jalankan `npm run package:extension` untuk membuat dua arsip dengan manifest yang sesuai browser:

- `form-helper-extension.zip` untuk Chrome/Chromium (background service worker).
- `form-helper-firefox.zip` untuk Firefox (background scripts/event page).

Ekstrak arsip yang sesuai, lalu muat folder hasil ekstrak lewat halaman Extensions dengan Developer mode dan **Load unpacked** di Chromium, atau `about:debugging` di Firefox desktop. Untuk Firefox Android, buat kredensial AMO API dan jalankan `npx web-ext sign --channel=unlisted --source-dir=/path/ke/folder-firefox-yang-diekstrak --api-key="$AMO_API_KEY" --api-secret="$AMO_API_SECRET"`. Hasil `.xpi` muncul di `web-ext-artifacts/`; pasang XPI yang ditandatangani melalui Firefox. Gunakan `form-helper-extension.zip` pada Chromium Android dan `form-helper-firefox.zip` pada Firefox; manifest Chromium tidak lagi memuat field khusus Firefox.

Buka **Pengaturan Form Helper** dari menu **Bantuan dan masukan** di Google Forms atau menu **Form Helper** di halaman HEBAT. Masukkan Base URL API dan token klien, pilih model, lalu setujui pemrosesan data. Di HEBAT tombol **Muat soal halaman ini** memindai halaman kuis yang sedang terbuka. Ikon bintang `type=button` hanya meminta dan menampilkan saran; secara default ekstensi tidak mengubah jawaban, dan pengisian input langsung hanya berlaku di Google Forms bila diaktifkan secara manual oleh pengguna. Ekstensi tidak mencegat navigasi atau mengirim form kuis. Permintaan jawaban dikirim ke Vercel; log server hanya mencatat metadata permintaan. Moodle tetap dapat mencatat pemuatan halaman dan gambar normal yang dilakukan browser saat halaman kuis dibuka.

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

Fixture Google Forms ada di `tests/fixtures/questions.html` (markup sintetis) dan `tests/fixtures/gforms-real.html` (potongan DOM **asli** hasil render Chromium dari form uji publik: soal bergambar, opsi bergambar, dropdown, isian singkat); parser HEBAT juga diuji dengan markup lokal dan snapshot halaman `HEBAT.md`. `tests/direct-fill.test.js` menguji modul pengisian (meniru perilaku Google, termasuk dropdown yang membuat ulang elemen opsi) dan alur lengkap bintang → saran → isi langsung, termasuk bahwa HEBAT tidak pernah diisi. Test unit memakai provider palsu dan tidak memanggil layanan eksternal.

Pengujian end-to-end di browser sungguhan (Chromium + Playwright, tidak menjadi dependency repo) dilakukan terhadap form uji publik: isian teks, dropdown, radio pada soal bergambar dan seluruh 40 soal halaman 2 diisi lewat ekstensi lalu diverifikasi lewat `FormData` milik Google.

### Batas yang belum diverifikasi pada form Google sungguhan

Form uji hanya memuat isian singkat, dropdown, dan pilihan ganda (termasuk gambar soal/opsi). Logika untuk kotak centang, paragraf, skala linier, kisi, tanggal, dan waktu (kolom Jam/Menit + AM/PM) ditulis dari struktur role/aria Google yang diketahui dan diuji hanya pada markup sintetis. Bila Google memakai pola berbeda, status panel akan menampilkan `⚠ ... gagal diisi` (bukan sukses palsu); laporkan DOM-nya agar selector diperbaiki.

## Batas penggunaan

Gunakan sesuai aturan dosen/penyelenggara ujian. Tidak ada fitur penyamaran atau anti-deteksi. Secara default ekstensi hanya menampilkan saran; input langsung ke Google Forms (termasuk pilihan ganda maupun esai) hanya berjalan jika diaktifkan secara manual oleh pengguna, dan pengisian otomatis tidak diaktifkan di HEBAT. Log API hanya menyimpan metadata tipe soal, provider, status, latensi, dan kode error; isi pertanyaan dan gambar tidak dicatat.
