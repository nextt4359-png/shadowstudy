const MAX_DATA_URL_LENGTH = 320000;

export function readAndCompressImage(file: File, maxSize = 384): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read file'));
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!result) {
        reject(new Error('Empty image'));
        return;
      }

      if (file.type === 'image/svg+xml' && result.length <= MAX_DATA_URL_LENGTH) {
        resolve(result);
        return;
      }

      const img = new Image();
      img.onerror = () => resolve(result.slice(0, MAX_DATA_URL_LENGTH));
      img.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(result.slice(0, MAX_DATA_URL_LENGTH));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);

        let quality = 0.86;
        let encoded = canvas.toDataURL('image/webp', quality);
        while (encoded.length > MAX_DATA_URL_LENGTH && quality > 0.4) {
          quality -= 0.12;
          encoded = canvas.toDataURL('image/webp', quality);
        }

        if (encoded.length > MAX_DATA_URL_LENGTH) {
          encoded = canvas.toDataURL('image/jpeg', 0.65);
        }

        resolve(encoded);
      };
      img.src = result;
    };
    reader.readAsDataURL(file);
  });
}
