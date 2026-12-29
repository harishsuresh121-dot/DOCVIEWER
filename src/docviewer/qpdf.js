export async function processQpdf(file, operation, password = '') {
  const bytes = await file.arrayBuffer();
  if (bytes.byteLength > 80 * 1024 * 1024) throw new Error('This operation supports files up to 80 MB.');
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./qpdf.worker.js', import.meta.url), { type: 'module' });
    const timeout = setTimeout(() => { worker.terminate(); reject(new Error('Processing timed out. Try a smaller file.')); }, 120000);
    const end = () => { clearTimeout(timeout); worker.terminate(); };
    worker.onmessage = ({ data }) => { end(); data.error ? reject(new Error(data.error)) : resolve(new Blob([data.bytes], { type: 'application/pdf' })); };
    worker.onerror = () => { end(); reject(new Error('PDF processing failed. Try a smaller, valid PDF.')); };
    worker.postMessage({ bytes, operation, password }, [bytes]);
  });
}
