# Peta Community

Peta Community adalah editor peta pikiran untuk menyusun gagasan, catatan, dan hubungan antartopik. Editor bisa dicoba di browser tanpa akun. Untuk menyimpan peta di server, mengelola akses, dan berbagi dengan orang lain, jalankan aplikasi beserta API.

![Editor Peta Community menampilkan peta fiktif Perpustakaan Orbit dengan cabang koleksi buku, ruang baca, klub cerita, dan layanan keliling.](docs/media/perpustakaan-orbit.png)

## Coba editor lokal

Siapkan Node.js 22.12 atau lebih baru dan pnpm 10.14.0. Jalankan perintah ini dari folder proyek.

```sh
pnpm install --frozen-lockfile
pnpm preview:editor:build
pnpm preview:editor
```

Buka `http://127.0.0.1:4310`. Peta **Perpustakaan Orbit** adalah contoh fiktif yang bisa diedit. Pilih simpul lalu tekan `Tab` untuk menambah anak, `Enter` untuk menambah saudara, atau `F2` untuk mengganti label. Gunakan menu ekspor untuk menyimpan salinan JSON atau SVG.

Demo mendukung tautan web di node. Untuk berbagi, memakai riwayat versi server, atau mengunggah lampiran, jalankan aplikasi dan API. Perubahan di demo tersimpan di browser untuk alamat tersebut. Menghapus data situs juga menghapus perubahan itu. Gunakan ekspor jika ingin menyimpan salinan di luar browser.

## Jalankan aplikasi dan API

Salin konfigurasi contoh dan isi `OWNER_PASSWORD` dengan kata sandi milik Anda. Atur `OWNER_EMAIL` untuk akun lokal. Contoh ini memakai file store pada folder `.peta-data/community`. Untuk uji pertama gunakan data fiktif, folder baru yang dapat ditulis, serta database dan Redis khusus uji jika fitur tersebut diaktifkan.

```sh
cp .env.example .env.local
pnpm db:generate
```

Jalankan `pnpm dev:api` di terminal pertama dan `pnpm dev` di terminal kedua. Buka `http://127.0.0.1:3100`, lalu masuk dengan akun yang Anda atur. Dari daftar peta, buat dokumen baru atau impor [contoh Markdown Perpustakaan Orbit](tests/fixtures/perpustakaan-orbit.md). Untuk mencoba undangan atau tautan berbagi, gunakan dokumen contoh milik sendiri. Lampiran file memerlukan PostgreSQL.

| Pengaturan | Kapan diisi |
| --- | --- |
| `API_PORT`, `API_BASE_URL`, `API_PROXY_TARGET` | Setel bersama bila port API lokal diubah. Pertahankan `VITE_API_BASE_URL=.` agar permintaan browser lewat proxy web. |
| `DATA_ROOT` | Pilih folder baru yang dapat ditulis. File store menyimpan datanya di sini. Dengan PostgreSQL, berkas lampiran juga berada di folder ini. |
| `DATABASE_URL`, `SESSION_SECRET` | Untuk PostgreSQL, gunakan URL database milik Anda, isi rahasia sesi acak yang unik, ubah `STORAGE_DRIVER=postgres`, lalu jalankan `pnpm db:migrate`. |
| `REALTIME_PORT`, `REALTIME_PROXY_TARGET` | Jalankan `pnpm dev:realtime` untuk menguji layanan realtime. Setel target sesuai port. |
| `MCP_PUBLIC_HOST` | Panel akun menampilkan endpoint HTTPS berdasarkan hostname yang Anda atur. `pnpm dev:mcp` menyediakan layanan loopback di `http://127.0.0.1:3400/mcp`. Token akun memberi hak CRUD peta sesuai izin token dan workspace. Perlakukan token sebagai kredensial. |
| `REDIS_URL` | Setel Redis khusus instalasi bila menguji antrean persisten. Worker dapat dijalankan dengan `pnpm dev:worker`, tetapi handler pekerjaan saat ini masih mengembalikan status gagal. Worker tidak dibutuhkan untuk membuat dan berbagi peta. |

## Bagikan peta

Buka **Bagikan** di editor atau pilih peta dari panel **Berbagi**. Jika perlu, isi kata sandi dan masa berlaku sebelum memilih **Buat tautan**. Setelah server mengonfirmasi opsi, pilih **Salin**. Coba tautan di jendela privat dengan data fiktif sebelum mengirimkannya.

Siapa pun yang memiliki URL dapat membaca versi aktif peta, termasuk catatan, referensi, dan lampiran. Tautan memberi akses hanya-baca, dan penerima tetap dapat menyalin isi atau mengunduh lampiran. Jika Anda menetapkan kata sandi, penerima juga memerlukannya. Tautan tanpa tenggat berlaku sampai dicabut. Saat opsi diubah dalam dialog yang sama, aplikasi mencabut tautan dari dialog itu sebelum dapat membuat pengganti. Tautan lain dikelola masing-masing di panel **Berbagi**. Pencabutan menghentikan kunjungan berikutnya, sedangkan salinan yang sudah dibuat penerima tetap di perangkat mereka.

## Hosting sendiri

- Sajikan web melalui HTTPS dari hasil `pnpm build` dan arahkan rute aplikasi, termasuk `/app/…` dan `/share/…`, ke HTML aplikasi. Teruskan `/api/` ke API privat agar URL origin yang sama dapat dipakai. Setel `APP_URL` dan `CORS_ORIGIN` ke origin yang Anda gunakan. Untuk domain berbagi terpisah, isi `SHARE_HOST` pada API dan `VITE_SHARE_BASE_URL` saat build, lalu uji navigasi langsung dan API berbagi pada domain tersebut.
- Izinkan API diakses melalui reverse proxy tepercaya. Tetapkan ulang `X-Forwarded-Proto`, `X-Forwarded-For`, dan `X-Real-IP` dari koneksi terverifikasi. Hapus header `CF-Connecting-IP` dan `CF-Visitor` dari klien, atau isi dari lapisan tepercaya yang memang menyediakannya. API memakai informasi ini untuk membatasi percobaan masuk dan menetapkan cookie. [Dokumentasi header proxy](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header)
- Pertahankan port worker di loopback atau jaringan layanan privat. Rute antreannya menerima payload tanpa autentikasi aplikasi. Batasi akses langsung ke database dan Redis. Jika memakai PostgreSQL, cadangkan database dan direktori lampiran bersama. Jika memakai file store, cadangkan `DATA_ROOT`. Simpan `SESSION_SECRET` untuk pemulihan tautan berbagi yang sudah dibuat pada PostgreSQL.
- Periksa `/health/ready` sebelum membuka akses. Uji pembaca anonim, kata sandi, masa berlaku, pencabutan, dan lampiran dari profil browser lain. Integrasi gateway dan deployment produksi memerlukan pengujian pada instalasi Anda sendiri.

## Pengujian dan asal materi

Setelah instalasi paket, buat Prisma Client untuk typecheck dan tes API. Langkah ini tidak memerlukan database yang sedang berjalan.

```sh
pnpm db:generate
pnpm exec playwright install chromium --only-shell
pnpm check
```

Editor, skema dokumen, dan layanan berasal dari implementasi Peta. Visual README dibuat dari browser lokal dengan peta fiktif yang disertakan di repo ini. Lihat [atribusi komponen pihak ketiga](THIRD-PARTY.md) untuk pustaka dan ikon yang dipakai.
