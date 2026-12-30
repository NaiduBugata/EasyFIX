// How much one request may carry. Hosts such as Vercel accept less than the server itself; VITE_MAX_REQUEST_BYTES names their limit.
const LIMIT = Number(import.meta.env.VITE_MAX_REQUEST_BYTES) || 20_000_000;
export const LARGEST = LIMIT - 500_000; // characters of encoded files in one submission
const SMALL_HOST = LIMIT < 20_000_000;

/** Where the host accepts only small requests, a large photo is sent at a size that stays readable. PDFs are never changed. */
export async function fitted(file, side = 1800) {
  if (!SMALL_HOST || !/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 400_000) return file;
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, side / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    const pen = canvas.getContext("2d");
    pen.fillStyle = "#fff"; // JPEG has no transparency
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.82));
    return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }) : file;
  } catch {
    return file; // the usual checks then name the problem
  } finally {
    URL.revokeObjectURL(url);
  }
}
