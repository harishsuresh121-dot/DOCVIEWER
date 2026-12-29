import wasmUrl from '@arshad-shah/qpdf-wasm/qpdf.wasm?url';
import { configure, optimize, encrypt, decrypt } from '@arshad-shah/qpdf-wasm';
configure({ wasmUrl });
self.onmessage = async ({ data }) => {
  try {
    let result;
    const bytes = new Uint8Array(data.bytes);
    if (data.operation === 'protect') result = await encrypt(bytes, { userPassword: data.password, ownerPassword: data.password, permissions: { print: 'full', extract: true, modify: 'all' } });
    else if (data.operation === 'unlock') result = await decrypt(bytes, data.password || '');
    else result = await optimize(bytes, { objectStreams: 'generate', compressStreams: true, recompressFlate: true, removeUnreferenced: true });
    self.postMessage({ bytes: result.bytes, warnings: result.warnings }, [result.bytes.buffer]);
  } catch (error) { self.postMessage({ error: error.code === 'WRONG_PASSWORD' ? 'Incorrect PDF password.' : error.message }); }
};
