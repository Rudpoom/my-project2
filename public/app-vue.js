const { createApp } = Vue;

const routeMap = {
  "/": "gallery",
  "/gallery": "gallery",
  "/upload": "upload",
  "/my": "my",
  "/admin": "admin",
  "/account": "account",
  "/login": "login",
  "/register": "register"
};

createApp({
  data() {
    return {
      view: "gallery",
      me: null,
      gallery: [],
      my: [],
      admin: {
        users: [],
        images: []
      },
      sort: {
        gallery: "new",
        my: "new",
        admin: "new"
      },
      editTarget: null,
      forms: {
        login: { username: "", password: "" },
        register: { username: "", password: "", confirmPassword: "", avatarFile: null },
        upload: { title: "", description: "", file: null },
        account: { currentPassword: "", newPassword: "", confirmPassword: "", avatarFile: null }
      },
      errors: {
        login: "",
        register: "",
        upload: "",
        my: "",
        admin: "",
        account: ""
      },
      success: {
        account: ""
      },
      loading: {
        login: false,
        register: false,
        upload: false,
        account: false
      },
      toast: {
        show: false,
        message: "",
        timer: null
      },
      confirmDialog: {
        open: false,
        title: "",
        message: "",
        confirmText: "ยืนยัน",
        cancelText: "ยกเลิก"
      },
      confirmAction: null,
      lightbox: {
        open: false,
        src: "",
        info: null
      },
      eventSource: null,
      profileMenuOpen: false
    };
  },
  computed: {
    isAdmin() {
      return !!this.me && this.me.isAdmin;
    },
    sortedGallery() {
      return this.sortedImages(this.gallery, this.sort.gallery);
    },
    sortedMy() {
      return this.sortedImages(this.my, this.sort.my);
    },
    sortedAdminImages() {
      return this.sortedImages(this.admin.images, this.sort.admin);
    }
  },
  mounted() {
    this.setViewFromPath();
    this.initEvents();
    window.addEventListener("popstate", () => {
      this.setViewFromPath();
      this.refresh();
    });
    window.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        this.closeLightbox();
      }
    });
    this.bootstrap();
  },
  methods: {
    async api(url, options = {}) {
      const res = await fetch(url, options);
      let data = {};
      try {
        data = await res.json();
      } catch (err) {
        data = {};
      }
      if (!res.ok) {
        const message = data && data.message ? data.message : "เกิดข้อผิดพลาด";
        throw new Error(message);
      }
      return data;
    },
    sortedImages(list, mode) {
      const items = Array.isArray(list) ? [...list] : [];
      if (mode === "old") {
        return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      }
      if (mode === "downloads") {
        return items.sort((a, b) => {
          const diff = (b.downloadCount || 0) - (a.downloadCount || 0);
          if (diff !== 0) return diff;
          return b.createdAt.localeCompare(a.createdAt);
        });
      }
      if (mode === "likes") {
        return items.sort((a, b) => {
          const diff = (b.likeCount || 0) - (a.likeCount || 0);
          if (diff !== 0) return diff;
          return b.createdAt.localeCompare(a.createdAt);
        });
      }
      return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    initEvents() {
      if (!window.EventSource) return;
      this.eventSource = new EventSource("/api/events");
      this.eventSource.addEventListener("download", (event) => {
        try {
          const payload = JSON.parse(event.data || "{}");
          if (!payload.id) return;
          const updateCount = (items) => {
            if (!items) return;
            items.forEach((item) => {
              if (item.id === payload.id) {
                item.downloadCount = payload.downloadCount;
              }
            });
          };
          updateCount(this.gallery);
          updateCount(this.my);
          updateCount(this.admin.images);
          if (this.lightbox.info && this.lightbox.info.id === payload.id) {
            this.lightbox.info.downloadCount = payload.downloadCount;
          }
        } catch (err) {
          // ignore parse errors
        }
      });
      document.addEventListener("click", (event) => {
        const menu = document.querySelector(".profile-menu");
        if (!menu) return;
        if (!menu.contains(event.target)) {
          this.profileMenuOpen = false;
        }
      });
    },
    setViewFromPath() {
      const raw = window.location.pathname;
      const path = raw !== "/" ? raw.replace(/\/$/, "") : raw;
      this.view = routeMap[path] || "upload";
    },
    async navigate(path) {
      if (window.location.pathname === path) return;
      history.pushState({}, "", path);
      this.setViewFromPath();
      await this.refresh();
    },
    resetMessages() {
      Object.keys(this.errors).forEach((key) => {
        this.errors[key] = "";
      });
      this.success.account = "";
    },
    async bootstrap() {
      await this.fetchMe();
      if ((this.view === "login" || this.view === "register") && this.me) {
        await this.navigate("/");
        return;
      }
      await this.refresh();
    },
    async refresh() {
      this.resetMessages();
      if (this.view === "upload" && !this.me) {
        history.replaceState({}, "", "/login");
        this.view = "login";
      }
      if (this.view !== "login" && this.view !== "register") {
        await this.fetchGallery();
      }
      if (this.view === "my") {
        await this.fetchMy();
      }
      if (this.view === "admin" && this.isAdmin) {
        await this.fetchAdmin();
      }
    },
    async fetchMe() {
      const data = await this.api("/api/me");
      this.me = data.user;
    },
    async fetchGallery() {
      const data = await this.api("/api/gallery");
      this.gallery = data.images || [];
    },
    async fetchMy() {
      try {
        const data = await this.api("/api/my");
        this.my = (data.images || []).map((img) => ({
          ...img,
          editTitle: img.title,
          editDescription: img.description || ""
        }));
        if (this.editTarget) {
          const updated = this.my.find((img) => img.id === this.editTarget.id);
          if (updated) {
            this.editTarget = {
              id: updated.id,
              title: updated.editTitle,
              description: updated.editDescription
            };
          }
        }
      } catch (err) {
        this.errors.my = err.message;
      }
    },
    async fetchAdmin() {
      try {
        const data = await this.api("/api/admin/overview");
        this.admin.users = data.users || [];
        this.admin.images = data.images || [];
      } catch (err) {
        this.errors.admin = err.message;
      }
    },
    handleFile(event) {
      const file = event.target.files[0];
      this.forms.upload.file = file || null;
    },
    handleAvatar(event) {
      const file = event.target.files[0];
      this.forms.register.avatarFile = file || null;
    },
    handleAccountAvatar(event) {
      const file = event.target.files[0];
      this.forms.account.avatarFile = file || null;
    },
    async submitUpload() {
      this.errors.upload = "";
      if (!this.forms.upload.file) {
        this.errors.upload = "กรุณาเลือกไฟล์รูปภาพ";
        return;
      }
      this.loading.upload = true;
      try {
        const formData = new FormData();
        formData.append("title", this.forms.upload.title || "");
        formData.append("description", this.forms.upload.description || "");
        formData.append("image", this.forms.upload.file);
        await this.api("/api/upload", {
          method: "POST",
          body: formData
        });
        this.forms.upload = { title: "", description: "", file: null };
        await this.fetchMy();
        await this.fetchGallery();
        await this.navigate("/my");
      } catch (err) {
        this.errors.upload = err.message;
      } finally {
        this.loading.upload = false;
      }
    },
    async updateImage(img) {
      this.errors.my = "";
      try {
        await this.api(`/api/image/${img.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: img.editTitle,
            description: img.editDescription
          })
        });
        await this.fetchMy();
        await this.fetchGallery();
      } catch (err) {
        this.errors.my = err.message;
      }
    },
    openConfirm(options) {
      this.confirmDialog = {
        open: true,
        title: options.title || "ยืนยัน",
        message: options.message || "คุณต้องการดำเนินการต่อหรือไม่?",
        confirmText: options.confirmText || "ยืนยัน",
        cancelText: options.cancelText || "ยกเลิก"
      };
      this.confirmAction = options.onConfirm || null;
    },
    closeConfirm() {
      this.confirmDialog.open = false;
      this.confirmAction = null;
    },
    confirmProceed() {
      const action = this.confirmAction;
      this.closeConfirm();
      if (action) {
        action();
      }
    },
    async performDeleteImage(img) {
      this.errors.my = "";
      try {
        await this.api(`/api/image/${img.id}`, { method: "DELETE" });
        await this.fetchMy();
        await this.fetchGallery();
        if (this.editTarget && this.editTarget.id === img.id) {
          this.editTarget = null;
        }
      } catch (err) {
        this.errors.my = err.message;
      }
    },
    deleteImage(img) {
      this.openConfirm({
        title: "ลบรูปนี้หรือไม่?",
        message: "การลบจะไม่สามารถกู้คืนได้",
        confirmText: "ลบรูป",
        onConfirm: () => this.performDeleteImage(img)
      });
    },
    startEdit(img) {
      this.editTarget = {
        id: img.id,
        title: img.editTitle || img.title,
        description: img.editDescription || ""
      };
    },
    cancelEdit() {
      this.editTarget = null;
    },
    async saveEdit() {
      if (!this.editTarget) return;
      this.errors.my = "";
      try {
        await this.api(`/api/image/${this.editTarget.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: this.editTarget.title,
            description: this.editTarget.description
          })
        });
        await this.fetchMy();
        await this.fetchGallery();
        this.editTarget = null;
      } catch (err) {
        this.errors.my = err.message;
      }
    },
    async performAdminDeleteImage(img) {
      this.errors.admin = "";
      try {
        await this.api(`/api/admin/image/${img.id}`, { method: "DELETE" });
        await this.fetchAdmin();
        await this.fetchGallery();
      } catch (err) {
        this.errors.admin = err.message;
      }
    },
    adminDeleteImage(img) {
      this.openConfirm({
        title: "ลบรูปนี้หรือไม่?",
        message: "การลบจะไม่สามารถกู้คืนได้",
        confirmText: "ลบรูป",
        onConfirm: () => this.performAdminDeleteImage(img)
      });
    },
    async toggleAdmin(user) {
      this.errors.admin = "";
      try {
        await this.api(`/api/admin/user/${user.id}/toggle-admin`, { method: "POST" });
        await this.fetchAdmin();
      } catch (err) {
        this.errors.admin = err.message;
      }
    },
    async performDeleteUser(user) {
      this.errors.admin = "";
      try {
        await this.api(`/api/admin/user/${user.id}`, { method: "DELETE" });
        await this.fetchAdmin();
        await this.fetchGallery();
      } catch (err) {
        this.errors.admin = err.message;
      }
    },
    deleteUser(user) {
      this.openConfirm({
        title: "ลบผู้ใช้นี้หรือไม่?",
        message: "รูปทั้งหมดของผู้ใช้นี้จะถูกลบด้วย",
        confirmText: "ลบผู้ใช้",
        onConfirm: () => this.performDeleteUser(user)
      });
    },
    async login() {
      this.errors.login = "";
      this.loading.login = true;
      try {
        await this.api("/api/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(this.forms.login)
        });
        this.forms.login = { username: "", password: "" };
        await this.fetchMe();
        await this.navigate("/");
      } catch (err) {
        this.errors.login = err.message;
      } finally {
        this.loading.login = false;
      }
    },
    async register() {
      this.errors.register = "";
      this.loading.register = true;
      try {
        const formData = new FormData();
        formData.append("username", this.forms.register.username);
        formData.append("password", this.forms.register.password);
        formData.append("confirmPassword", this.forms.register.confirmPassword);
        if (this.forms.register.avatarFile) {
          formData.append("avatar", this.forms.register.avatarFile);
        }
        await this.api("/api/register", {
          method: "POST",
          body: formData
        });
        this.forms.register = { username: "", password: "", confirmPassword: "", avatarFile: null };
        await this.fetchMe();
        await this.navigate("/");
      } catch (err) {
        this.errors.register = err.message;
      } finally {
        this.loading.register = false;
      }
    },
    async logout() {
      await this.api("/api/logout", { method: "POST" });
      this.me = null;
      await this.navigate("/");
    },
    async changePassword() {
      this.errors.account = "";
      this.success.account = "";
      this.loading.account = true;
      try {
        await this.api("/api/account/password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(this.forms.account)
        });
        this.success.account = "เปลี่ยนรหัสผ่านสำเร็จ";
        this.forms.account = { currentPassword: "", newPassword: "", confirmPassword: "" };
      } catch (err) {
        this.errors.account = err.message;
      } finally {
        this.loading.account = false;
      }
    },
    async updateAvatar() {
      this.errors.account = "";
      this.success.account = "";
      if (!this.forms.account.avatarFile) {
        this.errors.account = "กรุณาเลือกรูปโปรไฟล์";
        return;
      }
      const formData = new FormData();
      formData.append("avatar", this.forms.account.avatarFile);
      try {
        await this.api("/api/account/avatar", {
          method: "POST",
          body: formData
        });
        this.forms.account.avatarFile = null;
        await this.fetchMe();
        await this.fetchGallery();
        if (this.view === "my") {
          await this.fetchMy();
        }
        if (this.view === "admin") {
          await this.fetchAdmin();
        }
        this.success.account = "อัปเดตรูปโปรไฟล์แล้ว";
      } catch (err) {
        this.errors.account = err.message;
      }
    },
    openLightbox(src, info = null) {
      this.lightbox.src = src;
      this.lightbox.info = info;
      this.lightbox.open = true;
    },
    async downloadImage(img) {
      const hasId = img && img.id;
      const updateCount = (items, value) => {
        if (!items) return;
        items.forEach((item) => {
          if (item.id === img.id) {
            item.downloadCount = value;
          }
        });
      };
      if (hasId) {
        const current = img.downloadCount || 0;
        const optimistic = current + 1;
        updateCount(this.gallery, optimistic);
        updateCount(this.my, optimistic);
        updateCount(this.admin.images, optimistic);
        if (this.lightbox.info && this.lightbox.info.id === img.id) {
          this.lightbox.info.downloadCount = optimistic;
        }
        try {
          const data = await this.api(`/api/image/${img.id}/download`, { method: "POST" });
          const newCount = typeof data.downloadCount === "number" ? data.downloadCount : optimistic;
          updateCount(this.gallery, newCount);
          updateCount(this.my, newCount);
          updateCount(this.admin.images, newCount);
          if (this.lightbox.info && this.lightbox.info.id === img.id) {
            this.lightbox.info.downloadCount = newCount;
          }
        } catch (err) {
          // keep optimistic count
        }
      }
      const link = document.createElement("a");
      link.href = img && img.url ? img.url : "";
      link.download = "";
      document.body.appendChild(link);
      link.click();
      link.remove();
      this.showToast("ดาวน์โหลดรูปภาพแล้ว");
    },
    showToast(message) {
      if (this.toast.timer) {
        clearTimeout(this.toast.timer);
      }
      this.toast.message = message;
      this.toast.show = true;
      this.toast.timer = setTimeout(() => {
        this.toast.show = false;
      }, 2200);
    },
    closeLightbox() {
      this.lightbox.open = false;
      this.lightbox.src = "";
      this.lightbox.info = null;
    },
    toggleProfileMenu() {
      this.profileMenuOpen = !this.profileMenuOpen;
    },
    formatDate(value) {
      if (!value) return "-";
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return "-";
      return date.toLocaleDateString("th-TH", {
        year: "numeric",
        month: "short",
        day: "numeric"
      });
    },
    async toggleLike(img) {
      if (!img || !img.id) return;
      try {
        const data = await this.api(`/api/image/${img.id}/like`, { method: "POST" });
        const updateLike = (items) => {
          if (!items) return;
          items.forEach((item) => {
            if (item.id === img.id) {
              item.likeCount = data.likeCount;
              item.likedByMe = data.liked;
            }
          });
        };
        updateLike(this.gallery);
        updateLike(this.my);
        updateLike(this.admin.images);
        if (this.lightbox.info && this.lightbox.info.id === img.id) {
          this.lightbox.info.likeCount = data.likeCount;
          this.lightbox.info.likedByMe = data.liked;
        }
      } catch (err) {
        if (err.message) {
          this.showToast(err.message);
        }
      }
    }
  }
}).mount("#app");
