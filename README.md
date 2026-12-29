# Peta Community

Susun ide, catatan, dan keputusan menjadi peta pikiran yang bisa diedit dari browser. Peta Community cocok untuk pelajar yang merangkum materi, fasilitator yang mengelompokkan ide, atau tim kecil yang menyiapkan rencana bersama.

[Coba demo lokal](#coba-demo-lokal) · [Pilih penyimpanan](#pilih-penyimpanan) · [Bagikan peta](#bagikan-peta) · [Atasi kendala](#atasi-kendala)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/orbit-editor-dark.webp">
  <img src="docs/media/orbit-editor-light.webp" alt="Editor Peta Community menampilkan peta fiktif Perpustakaan Orbit. Topik utama bercabang ke Koleksi buku, Ruang baca, Klub cerita, dan Layanan keliling.">
</picture>

*Tangkapan editor yang terhubung ke API, dengan data fiktif.* Cabang **Koleksi buku** memuat **Atlas langit** dan **Cerita petualangan**. Cabang **Ruang baca** memuat **Meja diskusi** dan **Sudut baca tenang**. **Klub cerita** punya jadwal baca hari Sabtu, dan **Layanan keliling** punya pemberhentian Taman Bintang. [Buka contoh Markdown](tests/fixtures/perpustakaan-orbit.md) untuk mengimpor peta ini di aplikasi.

## Coba demo lokal

**Prasyarat:** Git, Node.js 22.12 atau lebih baru, pnpm 10.14.0, dan browser. Instalasi awal membutuhkan internet untuk mengunduh dependensi.

```sh
git clone https://github.com/fahmyid/peta-fahra-community
cd peta-fahra-community
pnpm install --frozen-lockfile
pnpm preview:editor:build
pnpm preview:editor
```

1. Buka [editor lokal](http://127.0.0.1:4310) dan pilih **Mulai bekerja** jika panduan muncul.
2. Pilih simpul **Koleksi buku**. Jika simpul di luar layar, ketuk **Sesuaikan dengan layar (Fit)** pada kontrol zoom.
   - **Di HP**, ketuk **Anak** pada bilah aksi bawah. Ketik **Atlas langit**, lalu ketuk **Fit** untuk keluar dari isian dan menyimpan label. Untuk mengganti nama, pilih simpulnya, ketuk **Ubah**, lalu ketuk **Fit** setelah selesai.
   - **Dengan keyboard**, tekan `Tab` untuk menambah anak, ketik **Atlas langit**, lalu tekan `Enter` untuk menyimpan label dan `Escape` untuk menutup isian simpul berikutnya. Gunakan `F2` untuk mengganti nama.
3. Muat ulang halaman dan pastikan **Atlas langit** masih muncul. Ketuk **Fit** bila simpul di luar layar. Buka **Lainnya → JSON** untuk menyimpan salinan yang bisa diimpor kembali, atau **Lainnya → SVG** untuk menyimpan gambar peta.

Demo menyimpan perubahan di browser pada alamat yang sama. Menghapus data situs akan menghapus perubahan lokal. Demo berjalan tanpa akun, API, atau database. **Bagikan** dan **Riwayat versi** memerlukan API. Unggah lampiran juga memerlukan PostgreSQL.

## Pilih penyimpanan

| Kebutuhan | Jalur yang dipakai |
| --- | --- |
| Coba pintasan, relasi, sketsa dan tema | Demo lokal |
| Simpan peta di server, impor Markdown atau JSON, lihat riwayat versi dan buat tautan | Aplikasi + API dengan file store |
| Unggah lampiran gambar atau dokumen | Aplikasi + API dengan PostgreSQL |

**Menyimpan peta**

```mermaid
flowchart TB
    accTitle: Alur simpan peta
    accDescr: Editor aplikasi mengirim peta ke API untuk disimpan di file store atau PostgreSQL.
    A["Editor aplikasi"] --> B["API menyimpan peta"]
    B --> F["File store / PostgreSQL"]
```

Di aplikasi, editor mengirim peta lewat API ke file store atau PostgreSQL. Demo menulis ke penyimpanan browser.

**Membuka tautan**

```mermaid
flowchart TB
    accTitle: Alur membuka tautan peta
    accDescr: Penerima membuka tautan dan API memeriksa akses. Jika diizinkan, peta aktif tampil hanya-baca.
    P["Penerima membuka tautan"] --> S["API memeriksa akses"]
    S -->|Diizinkan| R["Peta aktif hanya-baca"]
```

Saat penerima membuka tautan, API memeriksa izin, termasuk kata sandi dan tenggat jika disetel. Jika akses diizinkan, penerima melihat peta aktif dalam mode hanya-baca.

Mulai dengan [file store](docs/setup.md#file-store) untuk login, mengelola peta dan berbagi secara lokal. Ikuti [setup PostgreSQL](docs/setup.md#postgresql) bila membutuhkan lampiran atau penyimpanan database. Panduan yang sama menjelaskan [hosting sendiri](docs/setup.md#hosting-sendiri) dan [pengujian](docs/setup.md#pengujian).

## Bagikan peta

Di aplikasi dengan API, buka peta dan pilih **Bagikan**. Di HP, buka **Lainnya → Bagikan** di bilah atas. Di demo lokal, gunakan **Lainnya → SVG** untuk membagikan gambar peta sebagai berkas.

1. Isi kata sandi dan masa berlaku bila perlu, lalu pilih **Buat tautan**.
2. Setelah tautan muncul, pilih **Salin**. Tempel di jendela privat untuk memastikan peta terbuka hanya-baca. Jika memakai kata sandi, masukkan kata sandi saat diminta.

Alamat `127.0.0.1` hanya bisa dibuka di perangkat yang menjalankan aplikasi. Untuk membuka aplikasi atau tautan dari HP atau perangkat lain, gunakan alamat [hosting](docs/setup.md#hosting-sendiri) yang dapat dijangkau perangkat tersebut.

Pemegang tautan dapat membaca versi aktif, menyalin isi, dan mengunduh lampiran yang dibagikan. Jika ada kata sandi, penerima juga memerlukannya. Tautan tanpa tenggat berlaku sampai dicabut. Ubah opsi di dialog untuk mencabut tautan yang dibuat di sana sebelum membuat pengganti. Kelola tautan lain di panel **Berbagi**. Pencabutan menghentikan akses berikutnya, sementara salinan yang sudah diambil tetap berada pada penerima.

## Atasi kendala

- **Versi Node atau pnpm berbeda.** Cek `node -v` dan `pnpm -v`, lalu ulangi pemasangan dengan versi prasyarat.
- **Port demo terpakai.** Di shell yang mendukung assignment POSIX, jalankan `PETA_PREVIEW_PORT=4311 pnpm preview:editor` dan buka alamat baru yang dicetak. Browser memakai penyimpanan berbeda untuk setiap port.
- **Login gagal atau API belum siap.** Ikuti [diagnosis file store](docs/setup.md#diagnosis). Jika typecheck atau build API gagal karena Prisma Client belum ada, jalankan `pnpm db:generate` dulu.

Langkah demo dan berbagi diperiksa dengan data fiktif pada Chromium di macOS, termasuk uji sentuh di layar HP emulasi. Lihat [batas uji](docs/setup.md#pengujian) dan [atribusi pustaka](THIRD-PARTY.md).
