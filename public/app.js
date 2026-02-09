const lightbox = document.getElementById("lightbox");
const lightboxImg = document.getElementById("lightbox-img");
const lightboxDownload = document.getElementById("lightbox-download");
const closeBtn = document.querySelector(".lightbox-close");

function openLightbox(src) {
  if (!lightbox) return;
  lightboxImg.src = src;
  lightboxDownload.href = src;
  lightbox.classList.remove("hidden");
}

function closeLightbox() {
  if (!lightbox) return;
  lightbox.classList.add("hidden");
  lightboxImg.src = "";
  lightboxDownload.href = "#";
}

document.addEventListener("click", (event) => {
  const viewBtn = event.target.closest(".js-view");
  if (viewBtn) {
    event.preventDefault();
    const src = viewBtn.dataset.full;
    if (src) openLightbox(src);
  }
});

if (closeBtn) {
  closeBtn.addEventListener("click", closeLightbox);
}

if (lightbox) {
  lightbox.addEventListener("click", (event) => {
    if (event.target === lightbox) {
      closeLightbox();
    }
  });
}

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    closeLightbox();
  }
});
