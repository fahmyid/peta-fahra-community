import type { MouseEvent } from 'react';
import { ArrowRight, FileClock, Focus, GitBranch, Network, Paperclip, Share2 } from 'lucide-react';
import { PublicAppearanceToggle, type PublicAppearanceProps } from './PublicAppearanceToggle';
import { PublicMapExample } from './PublicMapExample';
import { IdeaWorkflowDemo } from './IdeaWorkflowDemo';
import './public-pages.css';

interface PortfolioLandingProps extends PublicAppearanceProps {
  onOpenLogin: () => void;
}

export function PortfolioLanding({ onOpenLogin, colorMode, onColorModeChange }: PortfolioLandingProps) {
  const handleScrollToFeatures = (event: MouseEvent<HTMLAnchorElement>) => {
    const target = document.getElementById('portfolio-feature');
    if (!target) return;
    event.preventDefault();
    const reducedMotion = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
  };

  return (
    <div className="public-page">
      <a className="public-skip-link" href="#public-main">Langsung ke isi</a>
      <header className="public-nav">
        <a className="public-brand" href="/" aria-label="Peta Community, halaman utama"><span className="public-brand-mark" aria-hidden="true"><Network size={21} /></span><span>Peta <b>Community</b></span></a>
        <nav className="public-nav-actions" aria-label="Navigasi utama">
          <a className="public-nav-feature" href="#portfolio-feature" onClick={handleScrollToFeatures}>Cara kerja</a>
          <PublicAppearanceToggle {...(colorMode ? { colorMode } : {})} {...(onColorModeChange ? { onColorModeChange } : {})} />
          <button className="public-button public-button-secondary" type="button" onClick={onOpenLogin}>Masuk</button>
        </nav>
      </header>

      <main id="public-main">
        <section className="public-hero" aria-labelledby="landing-title">
          <div className="public-hero-heading">
            <div className="public-hero-copy">
              <p className="public-eyebrow"><span className="public-idea-mark" aria-hidden="true" />Peta ide &amp; workflow</p>
              <h1 id="landing-title">Rangkai ide,<br /><span>lihat alurnya.</span></h1>
              <p className="public-description">Mulai dari satu ide. Sambungkan langkahnya sampai rencana Anda terlihat jelas. Ada ruang untuk mencoba, mengubah arah, dan menemukan kemungkinan baru.</p>
              <div className="public-hero-actions">
                <button className="public-button public-button-primary" type="button" onClick={onOpenLogin}>Masuk ke workspace <ArrowRight size={18} aria-hidden="true" /></button>
                <a className="public-text-link" href="#portfolio-feature" onClick={handleScrollToFeatures}>Lihat cara kerja</a>
              </div>
              <p className="public-access-hint">Coba contoh di halaman ini. Masuk untuk mengerjakan peta Anda.</p>
            </div>
          </div>
          <div className="public-hero-demo"><IdeaWorkflowDemo /></div>
        </section>

        <section id="portfolio-feature" className="public-workflow" aria-labelledby="public-workflow-title">
          <div className="public-section-intro">
            <p className="public-eyebrow">Bentuk yang pas untuk ide Anda</p>
            <h2 id="public-workflow-title">Alurnya jelas.<br />Gayanya bebas.</h2>
            <p>Pilih bentuk node, garis, dan tema yang cocok dengan isi peta. Coba ganti gaya pada contoh ini.</p>
            <div className="public-workflow-details">
              <article className="public-workflow-item"><GitBranch size={22} aria-hidden="true" /><div><h3>Sambung satu ide lagi.</h3><p>Tekan <kbd>Tab</kbd> untuk cabang baru atau <kbd>Enter</kbd> untuk node sejajar. Tata letak mengikuti.</p></div></article>
              <article className="public-workflow-item"><Focus size={22} aria-hidden="true" /><div><h3>Temukan bagian yang penting.</h3><p>Warnai node atau gunakan Fokus cabang. Gambaran besar tetap ada saat Anda mendalami detail.</p></div></article>
            </div>
          </div>
          <PublicMapExample {...(colorMode ? { colorMode } : {})} />
        </section>

        <section className="public-context" aria-labelledby="public-context-title">
          <div className="public-context-heading"><p className="public-eyebrow">Dari coretan ke rencana</p><h2 id="public-context-title">Idenya berkembang.<br />Konteksnya tetap dekat.</h2><p>Lengkapi alur Anda dengan bahan yang dibutuhkan, lalu ajak orang lain melihat rencananya.</p></div>
          <dl className="public-context-list">
            <div><dt><Paperclip size={21} aria-hidden="true" />Bahan dekat dengan pembahasannya</dt><dd>Tambahkan gambar, tautan, PDF, dan dokumen pada node yang terkait.</dd></div>
            <div><dt><FileClock size={21} aria-hidden="true" />Perubahan bisa ditinjau kembali</dt><dd>Lihat riwayat dan pulihkan versi sebelumnya saat arah rencana berubah.</dd></div>
            <div><dt><Share2 size={21} aria-hidden="true" />Rencana siap dibawa keluar</dt><dd>Bagikan tautan baca, ekspor SVG atau PNG, atau cetak ke PDF. Akses tautan dapat dicabut kembali.</dd></div>
          </dl>
        </section>

        <section className="public-access" aria-labelledby="public-access-title">
          <div><p className="public-eyebrow">Bawa ide berikutnya ke Peta</p><h2 id="public-access-title">Bawa ide Anda.<br />Mulai merangkai.</h2><p>Masuk untuk mulai merangkai. Jika belum memiliki akun, hubungi pemilik workspace untuk mendapatkan akses.</p></div>
          <button className="public-button public-button-primary" type="button" onClick={onOpenLogin}>Masuk ke akun Anda</button>
        </section>
      </main>

      <footer className="public-footer"><span>Peta Community</span><p>Ruang untuk menghubungkan ide dan rencana.</p></footer>
    </div>
  );
}
