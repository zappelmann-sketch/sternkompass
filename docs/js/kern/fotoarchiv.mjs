import { fileNames, photoLine } from './testbericht.mjs';
import { checksum } from './zip.mjs';

// Keep the JPEG and its report line in one transaction. Reading the counter or
// restoring the report only needs the small index, even after a long field test.
export function openPhotoArchive() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('sternkompass.fotos', 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('index', { keyPath: 'number' }).createIndex('name', 'name', { unique: true });
      db.createObjectStore('images');
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(archive(db));
    };
  });
}

function archive(db) {
  function transaction(mode, work) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['index', 'images'], mode);
      // A synchronous error in an IDB callback would otherwise also be
      // reported as an uncaught page error, or leave an incomplete write.
      let failure;
      function abort(error) {
        failure = error;
        try { tx.abort(); } catch { /* The browser has already aborted it. */ }
      }
      tx.onabort = () => reject(failure ?? tx.error ?? Error('Fototransaktion abgebrochen'));
      let result;
      try {
        result = work(tx.objectStore('index'), tx.objectStore('images'), abort);
      } catch (error) {
        abort(error);
      }
      tx.oncomplete = () => {
        try { resolve(result()); } catch (error) { reject(error); }
      };
    });
  }

  return {
    list() {
      return transaction('readonly', index => {
        const entries = index.getAll();
        return () => entries.result;
      });
    },
    async add(date, shot, blob) {
      const name = fileNames(date).image;
      const crc = await checksum(blob);
      return transaction('readwrite', (index, images, abort) => {
        const count = index.count();
        let entries;
        count.onsuccess = () => {
          try {
            const number = count.result + 1;
            const entry = { number, name, line: photoLine(number, date, shot), size: blob.size, crc };
            // add rejects duplicate names, including a clock reset during a test.
            images.add(blob, number);
            index.add(entry);
            entries = index.getAll();
          } catch (error) {
            abort(error);
          }
        };
        return () => entries.result;
      });
    },
    files() {
      return transaction('readonly', (index, images) => {
        const rows = index.getAll();
        const blobs = images.getAll();
        return () => rows.result.map((entry, i) => {
          const blob = blobs.result[i];
          if (!blob || blob.size !== entry.size) throw Error('Foto fehlt');
          return { ...entry, blob };
        });
      });
    },
    clear() {
      return transaction('readwrite', (index, images) => {
        index.clear();
        images.clear();
        return () => [];
      });
    },
  };
}
