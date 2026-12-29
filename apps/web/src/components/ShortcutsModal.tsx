import { X } from 'lucide-react';
import { useDialogFocusTrap } from '../hooks/useDialogFocusTrap';

interface ShortcutsModalProps {
  onClose: () => void;
}

export function ShortcutsModal({ onClose }: ShortcutsModalProps) {
  const dialogRef = useDialogFocusTrap<HTMLDivElement>(onClose);
  const groups = [
    {
      title: 'Membuat struktur',
      shortcuts: [
        { key: 'Tab', desc: 'Tambah node anak lalu langsung menulis' },
        { key: 'Enter', desc: 'Tambah node saudara lalu langsung menulis' },
        { key: 'F2 / Double-click', desc: 'Edit label node terpilih' },
        { key: 'Shift + Enter', desc: 'Baris baru di dalam label' },
      ],
    },
    {
      title: 'Mengedit pilihan',
      shortcuts: [
        { key: 'Shift + Klik', desc: 'Tambah atau kurangi node dari pilihan' },
        { key: 'Delete / Backspace', desc: 'Hapus node atau cabang terpilih' },
        { key: '⌘ / Ctrl + Z', desc: 'Batalkan tindakan terakhir' },
        { key: '⌘ / Ctrl + Shift + Z', desc: 'Ulangi tindakan' },
        { key: '⌘ / Ctrl + C', desc: 'Salin cabang' },
        { key: '⌘ / Ctrl + X', desc: 'Siapkan pindah cabang; tempel ke induk tujuan' },
        { key: '⌘ / Ctrl + V', desc: 'Tempel cabang, gambar, atau tautan' },
        { key: '⌘ / Ctrl + D', desc: 'Duplikasi cabang' },
        { key: 'Alt + ← / →', desc: 'Naikkan cabang atau jadikan anak cabang sebelumnya' },
        { key: 'Alt + ↑ / ↓', desc: 'Ubah urutan cabang di antara saudara' },
        { key: 'Escape', desc: 'Batalkan edit atau jeda pintasan kanvas; lanjutkan dengan Tab untuk menuju kontrol' },
      ],
    },
    {
      title: 'Menavigasi tampilan',
      shortcuts: [
        { key: '↑ / ↓ / ← / →', desc: 'Pindah ke node terdekat' },
        { key: '[ / ]', desc: 'Sembunyikan / tampilkan cabang pada mode Peta dengan satu node dipilih' },
        { key: 'P', desc: 'Buka atau tutup panel properti' },
        { key: 'Home', desc: 'Pusatkan node utama' },
        { key: '0', desc: 'Muat seluruh peta ke layar' },
        { key: '+ / -', desc: 'Perbesar atau perkecil kanvas' },
        { key: 'Space + drag', desc: 'Geser kanvas' },
      ],
    },
    {
      title: 'Mengelola map',
      shortcuts: [
        { key: '⌘ / Ctrl + K', desc: 'Cari node atau perintah, kecuali saat mengetik' },
        { key: '⌘ / Ctrl + J', desc: 'Rapikan seluruh tata letak peta saat kanvas fokus' },
        { key: '⌘ / Ctrl + F', desc: 'Cari map saat kanvas fokus, input tetap memakai Find browser' },
        { key: '⌘ / Ctrl + Shift + F', desc: 'Aktifkan atau nonaktifkan mode fokus saat kanvas fokus' },
        { key: '?', desc: 'Buka daftar pintasan ini' },
      ],
    },
    {
      title: 'Mode Sketsa',
      shortcuts: [
        { key: '1 / 2', desc: 'Pilih pena atau stabilo' },
      ],
    },
  ];

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-dialog-title"
        onMouseDown={(e) => e.stopPropagation()}
        className="modal-card shortcuts-dialog"
      >
        <div className="modal-header">
          <h3 id="shortcuts-dialog-title">Pintasan Keyboard</h3>
          <button className="icon-btn" data-autofocus onClick={onClose} aria-label="Tutup modal">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ gap: '10px' }}>
          <p className="shortcut-context-note">Pintasan struktur, pilihan, dan tampilan aktif ketika kanvas fokus. Gunakan Cmd (⌘) di macOS dan Ctrl di Windows. Ctrl atau Cmd K juga tersedia dari kontrol editor selain kolom teks. Tekan Escape lalu Tab untuk berpindah ke kontrol tanpa membuat node; klik area kosong peta untuk mengaktifkan pintasan kembali.</p>
          <div className="shortcut-groups">
            {groups.map((group) => (
              <section key={group.title} className="shortcut-group" aria-labelledby={`shortcut-group-${group.title}`}>
                <h4 id={`shortcut-group-${group.title}`}>{group.title}</h4>
                <div className="shortcut-list">
                  {group.shortcuts.map((shortcut) => (
                    <div key={shortcut.key} className="shortcut-row">
                      <span>{shortcut.desc}</span>
                      <kbd className="shortcut-badge">{shortcut.key}</kbd>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn primary" onClick={onClose}>Mengerti</button>
        </div>
      </div>
    </div>
  );
}
