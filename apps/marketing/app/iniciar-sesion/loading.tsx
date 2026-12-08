import Image from 'next/image';
import styles from '@/components/Login.module.css';

export default function Loading() {
  return (
    <main className={styles.loadingPage}>
      <div className={styles.loadingPanel} role="status">
        <div className={styles.loadingMark} aria-hidden="true">
          <Image src="/images/codifika-symbol.webp" alt="" width={54} height={54} unoptimized />
        </div>
        <p>Preparando tu acceso comercial…</p>
      </div>
    </main>
  );
}
