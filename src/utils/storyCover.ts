export async function prepareStoryCover(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) {
    throw new Error("Vui lòng chọn tệp hình ảnh");
  }

  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();

    const scale = Math.min(1, 960 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Không thể xử lý ảnh bìa trên trình duyệt này");

    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.86, 0.68, 0.5]) {
      const cover = canvas.toDataURL("image/jpeg", quality);
      if (cover.length <= 240_000) return cover;
    }
    throw new Error("Ảnh bìa quá lớn. Vui lòng chọn ảnh có kích thước nhỏ hơn.");
  } finally {
    URL.revokeObjectURL(url);
  }
}
