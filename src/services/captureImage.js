function ratioParts(ratio) {
  const [width, height] = ratio.split(":").map(Number);
  if (!width || !height) throw new Error("Choose a supported photo ratio.");
  return { width, height, value: width / height };
}

function decodeImage(file) {
  if ("createImageBitmap" in window) {
    return createImageBitmap(file).then((bitmap) => ({
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      cleanup: () => bitmap.close(),
    })).catch(() => decodeImageElement(file));
  }
  return decodeImageElement(file);
}

function decodeImageElement(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => resolve({
      source: image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      cleanup: () => URL.revokeObjectURL(url),
    });
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("This camera image format cannot be cropped by this browser."));
    };
    image.src = url;
  });
}

function canvasBlob(canvas, type) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("The browser could not prepare this photo for the selected ratio."));
    }, type, 0.92);
  });
}

export async function cropPhotoToRatio(file, ratio) {
  const target = ratioParts(ratio);
  const image = await decodeImage(file);
  try {
    const sourceRatio = image.width / image.height;
    let cropWidth = image.width;
    let cropHeight = image.height;
    let x = 0;
    let y = 0;

    if (sourceRatio > target.value) {
      cropWidth = image.height * target.value;
      x = (image.width - cropWidth) / 2;
    } else {
      cropHeight = image.width / target.value;
      y = (image.height - cropHeight) / 2;
    }

    const maxDimension = 4096;
    const scale = Math.min(1, maxDimension / Math.max(cropWidth, cropHeight));
    const outputHeight = Math.floor((cropHeight * scale) / target.height) * target.height;
    if (outputHeight < target.height) {
      throw new Error("This camera image is too small to crop at the selected ratio.");
    }
    const outputWidth = outputHeight * target.width / target.height;
    const canvas = document.createElement("canvas");
    canvas.width = outputWidth;
    canvas.height = outputHeight;
    const context = canvas.getContext("2d", { alpha: file.type === "image/png" });
    if (!context) throw new Error("This browser cannot process the captured photo.");
    context.drawImage(
      image.source,
      x,
      y,
      cropWidth,
      cropHeight,
      0,
      0,
      outputWidth,
      outputHeight,
    );

    const outputType = ["image/jpeg", "image/png", "image/webp"].includes(file.type)
      ? file.type
      : "image/jpeg";
    return await canvasBlob(canvas, outputType);
  } finally {
    image.cleanup();
  }
}
