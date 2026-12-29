# Menjalankan aplikasi dan API

Clone repo dan pasang paket sesuai [README](../README.md#coba-demo-lokal). Untuk menjalankan aplikasi dengan API, Anda dapat langsung mengikuti konfigurasi di bawah setelah instalasi paket.

## Konfigurasi akun lokal

Dari folder proyek, buat `.env.local` sekali jika belum ada.

```sh
cp .env.example .env.local
```

Isi `OWNER_EMAIL` dan `OWNER_PASSWORD` untuk akun pemilik yang akan dipakai saat login. Untuk percobaan pertama, gunakan akun dan peta fiktif serta folder data baru yang bisa ditulis. Simpan konfigurasi dan data secara privat. Setelah mengisi akun, pilih [file store](#file-store) atau [PostgreSQL](#postgresql).

## File store

Selesaikan [konfigurasi akun lokal](#konfigurasi-akun-lokal). Dari folder proyek, buat Prisma Client. Perintah ini juga diperlukan sebelum build dan tes API, serta dapat dijalankan tanpa database aktif.

```sh
pnpm db:generate
```

Di `.env.local`, gunakan `STORAGE_DRIVER=file` dan setel `DATA_ROOT` ke folder simpan yang dapat ditulis. Nilai contoh adalah `./.peta-data/community` dari root proyek.

1. Jalankan `pnpm dev:api` di terminal pertama dan `pnpm dev` di terminal kedua. Kedua perintah dijalankan dari folder proyek.
2. Buka [aplikasi lokal](http://127.0.0.1:3100/login) dan masuk dengan akun lokal yang Anda atur.
3. Pilih **Peta kosong**. Jika dialog **Buat peta dengan cepat** muncul, pilih **Mulai bekerja**. Beri judul, lalu tambahkan simpul. Untuk mencoba peta yang sama dengan tangkapan README, pilih **Impor .md**, buka [Perpustakaan Orbit](../tests/fixtures/perpustakaan-orbit.md), lalu pilih **Impor peta**. Buka peta dari daftar.
4. Tunggu **Tersimpan di server** atau **Tersinkron ke server**, lalu muat ulang alamat peta. Untuk uji pertama, buat [tautan hanya-baca](../README.md#bagikan-peta) dan buka di jendela privat pada perangkat yang sama.

File store menyimpan peta, riwayat versi dan pengaturan berbagi tanpa database eksternal. Jalankan satu proses API per `DATA_ROOT`. Setiap proses memuat state ke memori dan menulis ulang seluruh `api-state.json`. Jika dua proses memakai folder yang sama, penulisan terakhir bisa menimpa perubahan proses lain. Untuk penyimpanan peta lintas proses atau unggah lampiran, pilih PostgreSQL.

### Diagnosis

- Buka [status API lokal](http://127.0.0.1:3200/health/ready). Jika koneksi gagal, periksa proses `pnpm dev:api` dan portnya. Jika responsnya HTTP 503, periksa apakah `DATA_ROOT` berupa direktori yang dapat ditulis. Pada PostgreSQL, periksa koneksi dan migrasi database.
- Jika status API siap tetapi login gagal, periksa email dan kata sandi di `.env.local`, lalu mulai ulang API setelah mengubah konfigurasi.
- Jika mengganti port API, sesuaikan `API_PORT`, `API_BASE_URL`, dan `API_PROXY_TARGET` di `.env.local`. Pertahankan `VITE_API_BASE_URL=.` untuk memakai proxy web lokal. Mulai ulang proses API dan web.
- Jika port web 3100 terpakai, jalankan `pnpm dev --port 4312` di terminal web. Isi `CORS_ORIGIN=http://127.0.0.1:4312` di `.env.local`, mulai ulang API, lalu buka halaman login pada port 4312. Cocokkan port tersebut dengan origin yang dipakai browser.
- Jika TypeScript melaporkan `PrismaClient` tidak ditemukan, jalankan `pnpm db:generate` dari folder proyek sebelum mengulang build atau check.

## PostgreSQL

Selesaikan [konfigurasi akun lokal](#konfigurasi-akun-lokal) dari clone bersih. Untuk percobaan pertama, gunakan database PostgreSQL kosong khusus uji dan folder lampiran baru.

1. Di `.env.local`, ubah `STORAGE_DRIVER` ke `postgres`. Isi `DATABASE_URL` dengan URL yang diberikan pengelola database, `SESSION_SECRET` dengan nilai acak unik, dan `DATA_ROOT` dengan direktori lampiran yang dapat ditulis.
2. Dari folder proyek, jalankan `pnpm db:generate`, lalu `pnpm db:migrate`.
3. Jalankan `pnpm dev:api` dan `pnpm dev` di terminal terpisah. Jika keduanya sudah berjalan, mulai ulang untuk memuat konfigurasi baru. [Status API lokal](http://127.0.0.1:3200/health/ready) seharusnya merespons HTTP 200.
4. Buka [halaman login lokal](http://127.0.0.1:3100/login) dan masuk dengan akun yang baru diatur. Buat peta dan tambahkan simpul seperti pada [langkah file store](#file-store). Tunggu **Tersimpan di server** atau **Tersinkron ke server**.
5. Pilih simpul, buka **Lampiran → File**, lalu unggah satu berkas fiktif. Tunggu nama berkas muncul **dan** status kembali ke **Tersimpan di server** atau **Tersinkron ke server**. Setelah keduanya terlihat, muat ulang dan pastikan berkas masih tercantum di simpul yang sama. Tunggu konfirmasi yang sama sebelum menutup tab.
6. Jika editor menampilkan **Gagal sinkron**, biarkan editor terbuka. **Muat versi server** membuka versi tersimpan dan meninggalkan perubahan lokal yang belum tersimpan. Pilih **Simpan sebagai salinan** jika ingin mempertahankan perubahan lokal sebagai peta terpisah.

Mengganti driver memakai penyimpanan berbeda. Data file store tidak otomatis pindah ke PostgreSQL. Untuk memulihkan penyimpanan PostgreSQL, cadangkan database serta direktori lampiran dan simpan `SESSION_SECRET` yang sama secara privat. Untuk file store, cadangkan `DATA_ROOT`.

## Hosting sendiri

Contoh berikut menyajikan hasil build dengan web dan API pada origin yang sama. Selesaikan [konfigurasi akun](#konfigurasi-akun-lokal) dan pilih penyimpanan lebih dulu. Untuk file store, pertahankan satu proses API per `DATA_ROOT`. Jika memakai PostgreSQL, terapkan migrasi sebelum menyalakan API.

1. Di `.env.local`, pertahankan `VITE_API_BASE_URL=.` agar browser menghubungi API lewat origin yang sama. Isi `APP_URL` dan `CORS_ORIGIN` dengan origin tempat web disajikan, yaitu skema, nama host, dan port bila ada.
2. Dari root proyek, jalankan perintah berikut. Biarkan proses API berjalan. `pnpm dev:api` memuat `.env.local` dari root dan mengikat `127.0.0.1:3200` secara default. Dari host API, buka [status siap](http://127.0.0.1:3200/health/ready) dan periksa HTTP 200 pada upstream langsung.

   ```sh
   pnpm db:generate
   pnpm build
   pnpm dev:api
   ```

3. Sajikan `apps/web/dist/` lewat reverse proxy dengan fallback ke `index.html` untuk rute seperti `/login`, `/app/`, dan `/share/`. Teruskan `/api/` **beserta prefiksnya** ke `http://127.0.0.1:3200` atau port yang disetel di `API_PORT`. Jalankan proxy dalam lingkungan jaringan yang sama dengan API agar alamat loopback menjangkau listener itu. Proxy dalam container dengan jaringan terpisah atau di mesin lain memiliki loopback sendiri. Pemeriksaan `/health/ready` di atas memakai upstream langsung.
4. Buka `/login` dari origin proxy, masuk, lalu buat peta dan uji tautannya dari jendela privat. Halaman login, editor, dan tampilan hanya-baca seharusnya dapat dimuat melalui proxy.

Uji lokal memakai HTTP loopback dan perintah root di atas. Untuk akses dari perangkat lain, gunakan origin HTTPS yang dapat dijangkau penerima, kelola proses API sebagai layanan, dan simpan data serta konfigurasi secara persisten. Bila memakai domain berbagi terpisah, setel `SHARE_HOST` di API serta `VITE_SHARE_BASE_URL` sebelum build web, lalu uji halaman tautan dan rute API berbagi pada domain tersebut.

- Gunakan reverse proxy tepercaya. Tetapkan ulang `X-Forwarded-Proto`, `X-Forwarded-For`, dan `X-Real-IP` dari koneksi yang terverifikasi. Hapus header `CF-Connecting-IP` dan `CF-Visitor` dari klien, atau tetapkan dari lapisan tepercaya yang menyediakannya. API memakai informasi ini untuk pembatasan login dan cookie. [Panduan header reverse proxy](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header)
- Batasi akses langsung ke database, Redis dan worker. Worker menerima payload antrean tanpa autentikasi aplikasi. Worker dan Redis tidak dibutuhkan untuk membuat atau berbagi peta.
- Uji akses dari profil anonim, termasuk kata sandi, tenggat, pencabutan dan lampiran yang dibagikan sebelum memberi akses ke peta berisi data sendiri.

Layanan opsional dapat dijalankan lewat `pnpm dev:realtime`, `pnpm dev:mcp`, dan `pnpm dev:worker`. Panel MCP memakai `MCP_PUBLIC_HOST` untuk endpoint HTTPS. Server lokalnya memakai port 3400 secara default. Simpan token MCP sebagai kredensial karena token memberi akses peta sesuai izinnya. `REDIS_URL` dapat dipakai untuk uji antrean persisten. Handler pekerjaan worker saat ini mengembalikan status gagal.

## Pengujian

```sh
pnpm db:generate
pnpm exec playwright install chromium --only-shell
pnpm check
```

Gerbang menjalankan typecheck, lint, tes, serta build web, API dan MCP. Pemakaian dasar yang diperiksa meliputi demo tanpa API, edit dan ekspor, login file store, impor contoh, lalu berbagi dan mencabut tautan. PostgreSQL memakai database loopback terpisah dengan data fiktif. Uji sentuh dan Nginx memakai Chromium emulasi HP dan HTTP loopback. HP fisik, Safari, Redis persisten, HTTPS dan deployment produksi belum diuji.
