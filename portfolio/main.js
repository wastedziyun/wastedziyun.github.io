/* 孟子云 · 作品集 2026 — interaction layer (no dependencies). */
(function () {
  "use strict";

  /* ------------------------------------------------------------------------
     Mobile directory
     ---------------------------------------------------------------------- */
  var head = document.querySelector(".site-head");
  var navToggle = document.querySelector(".nav-toggle");
  var siteNav = head ? head.querySelector(".site-nav") : null;

  function setNav(open) {
    if (!head || !navToggle || !siteNav) return;
    head.classList.toggle("nav-open", open);
    navToggle.setAttribute("aria-expanded", open ? "true" : "false");
    navToggle.querySelector(".nav-toggle__text").textContent = open ? "关闭" : "目录";
  }

  if (head && navToggle && siteNav) {
    navToggle.addEventListener("click", function () {
      setNav(!head.classList.contains("nav-open"));
    });
    siteNav.addEventListener("click", function (event) {
      if (event.target.closest("a")) setNav(false);
    });
    document.addEventListener("click", function (event) {
      if (head.classList.contains("nav-open") && !head.contains(event.target)) setNav(false);
    });
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && head.classList.contains("nav-open")) {
        setNav(false);
        navToggle.focus();
      }
    });
    var desktop = window.matchMedia("(min-width: 901px)");
    var closeOnDesktop = function (event) {
      if (event.matches) setNav(false);
    };
    if (desktop.addEventListener) desktop.addEventListener("change", closeOnDesktop);
    else if (desktop.addListener) desktop.addListener(closeOnDesktop);
  }

  /* ------------------------------------------------------------------------
     Only one piece of time-based media plays at a time.
     The capture phase catches media events that do not bubble.
     ---------------------------------------------------------------------- */
  document.addEventListener(
    "play",
    function (event) {
      var source = event.target;
      if (!source || !source.matches || !source.matches("audio, video")) return;
      document.querySelectorAll("audio, video").forEach(function (other) {
        if (other !== source && !other.paused) other.pause();
      });
      document.querySelectorAll(".video-shell").forEach(function (shell) {
        if (shell.querySelector("video") !== source) {
          var launch = shell.querySelector(".video-launch");
          if (launch) {
            shell.classList.remove("is-playing");
            launch.tabIndex = 0;
            launch.removeAttribute("aria-hidden");
          }
        }
      });
    },
    true
  );

  /* ------------------------------------------------------------------------
     Video: a designed launch control in front of native video controls.
     Once playback starts, the browser's own controls remain available.
     ---------------------------------------------------------------------- */
  document.querySelectorAll(".video-shell").forEach(function (shell) {
    var video = shell.querySelector("video");
    var launch = shell.querySelector(".video-launch");
    if (!video || !launch) return;

    // The authored cover is the first visual layer. Native controls return
    // as soon as real playback starts, while the markup keeps them available
    // as a no-script fallback.
    video.removeAttribute("controls");

    launch.addEventListener("click", function () {
      var request = video.play();
      if (request && typeof request.catch === "function") request.catch(function () {});
    });
    video.addEventListener("play", function () {
      video.controls = true;
      shell.classList.add("is-playing");
      launch.tabIndex = -1;
      launch.setAttribute("aria-hidden", "true");
    });
    video.addEventListener("ended", function () {
      shell.classList.remove("is-playing");
      launch.tabIndex = 0;
      launch.removeAttribute("aria-hidden");
      launch.focus({ preventScroll: true });
    });
  });

  /* ------------------------------------------------------------------------
     Audio: real file, progressive enhancement.
     Without JS the browser's native audio element stays usable.
     ---------------------------------------------------------------------- */
  function formatTime(seconds) {
    if (!isFinite(seconds) || seconds < 0) seconds = 0;
    var whole = Math.floor(seconds);
    var minutes = Math.floor(whole / 60);
    var secs = whole % 60;
    return String(minutes).padStart(2, "0") + ":" + String(secs).padStart(2, "0");
  }

  document.querySelectorAll("[data-audio-player]").forEach(function (player) {
    var audio = player.querySelector("audio");
    var playButton = player.querySelector(".audio-play");
    var seek = player.querySelector(".audio-seek");
    var timeLabel = player.querySelector(".audio-time");
    if (!audio || !playButton || !seek || !timeLabel) return;

    var fallbackDuration = parseFloat(player.dataset.duration || "0") || 0;
    var title = player.dataset.trackTitle || "音频";
    player.classList.add("audio-enhanced");

    function duration() {
      return isFinite(audio.duration) && audio.duration > 0 ? audio.duration : fallbackDuration;
    }

    function update(syncSeek) {
      var total = duration();
      var current = audio.currentTime || 0;
      var progress = total > 0 ? Math.min(100, Math.max(0, (current / total) * 100)) : 0;
      var playing = !audio.paused && !audio.ended;
      player.style.setProperty("--progress", progress.toFixed(2) + "%");
      if (syncSeek) seek.value = progress.toFixed(2);
      seek.setAttribute("aria-valuetext", formatTime(current) + " / " + formatTime(total));
      timeLabel.textContent = formatTime(current) + " / " + formatTime(total);
      playButton.classList.toggle("is-playing", playing);
      playButton.setAttribute("aria-pressed", playing ? "true" : "false");
      playButton.setAttribute("aria-label", (playing ? "暂停：" : "播放：") + title);
    }

    playButton.addEventListener("click", function () {
      if (audio.paused || audio.ended) {
        var request = audio.play();
        if (request && typeof request.catch === "function") request.catch(function () {});
      } else {
        audio.pause();
      }
    });

    seek.addEventListener("input", function () {
      var total = duration();
      if (total > 0) audio.currentTime = Math.min(total - 0.02, Math.max(0, (parseFloat(seek.value) / 100) * total));
      update(false);
    });

    ["loadedmetadata", "durationchange", "timeupdate", "play", "pause", "ended", "seeked"].forEach(function (name) {
      audio.addEventListener(name, function () {
        update(name === "timeupdate" || name === "loadedmetadata" || name === "ended");
      });
    });
    update(true);
  });

  /* ------------------------------------------------------------------------
     Editorial lightbox for artwork, stills and screenshots.
     Supports grouped prev/next, Esc, backdrop click, and focus restoration.
     ---------------------------------------------------------------------- */
  var lightbox = document.querySelector("[data-lightbox-root]");
  if (lightbox) {
    var lbImage = lightbox.querySelector(".lightbox__img");
    var lbCaption = lightbox.querySelector(".lightbox__caption");
    var lbClose = lightbox.querySelector("[data-lb-close]");
    var lbPrev = lightbox.querySelector("[data-lb-prev]");
    var lbNext = lightbox.querySelector("[data-lb-next]");
    var lbTriggers = [];
    var lbIndex = 0;
    var lbReturnFocus = null;

    function showLightboxItem() {
      var trigger = lbTriggers[lbIndex];
      if (!trigger) return;
      lbImage.src = trigger.dataset.lightbox || "";
      lbImage.alt = trigger.dataset.alt || "";
      var note = trigger.dataset.caption || "";
      lbCaption.textContent = lbTriggers.length > 1 ? (lbIndex + 1) + " / " + lbTriggers.length + " · " + note : note;
      var multiple = lbTriggers.length > 1;
      lbPrev.hidden = !multiple;
      lbNext.hidden = !multiple;
    }

    function closeLightbox() {
      if (lightbox.hidden) return;
      lightbox.classList.remove("is-open");
      lightbox.hidden = true;
      document.body.classList.remove("lightbox-open");
      document.removeEventListener("keydown", onLightboxKeydown);
      if (lbReturnFocus && typeof lbReturnFocus.focus === "function") {
        lbReturnFocus.focus({ preventScroll: true });
      }
    }

    function stepLightbox(direction) {
      if (lbTriggers.length < 2) return;
      lbIndex = (lbIndex + direction + lbTriggers.length) % lbTriggers.length;
      showLightboxItem();
    }

    function onLightboxKeydown(event) {
      if (lightbox.hidden) return;
      if (event.key === "Escape") {
        event.preventDefault();
        closeLightbox();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        stepLightbox(1);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        stepLightbox(-1);
      } else if (event.key === "Tab") {
        var focusable = Array.prototype.filter.call(
          lightbox.querySelectorAll("button"),
          function (button) { return !button.hidden; }
        );
        if (!focusable.length) return;
        var first = focusable[0];
        var last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    }

    document.querySelectorAll("[data-lightbox]").forEach(function (trigger) {
      trigger.addEventListener("click", function (event) {
        if (trigger.tagName === "A") event.preventDefault();
        var gallery = trigger.dataset.gallery || "default";
        lbTriggers = Array.prototype.filter.call(
          document.querySelectorAll("[data-lightbox]"),
          function (item) { return (item.dataset.gallery || "default") === gallery; }
        );
        lbIndex = Math.max(0, lbTriggers.indexOf(trigger));
        lbReturnFocus = trigger;
        showLightboxItem();
        lightbox.hidden = false;
        document.body.classList.add("lightbox-open");
        document.addEventListener("keydown", onLightboxKeydown);
        window.requestAnimationFrame(function () {
          lightbox.classList.add("is-open");
          lbClose.focus({ preventScroll: true });
        });
      });
    });

    lbClose.addEventListener("click", closeLightbox);
    lbPrev.addEventListener("click", function () { stepLightbox(-1); });
    lbNext.addEventListener("click", function () { stepLightbox(1); });
    lightbox.addEventListener("click", function (event) {
      if (event.target === lightbox) closeLightbox();
    });
  }
})();
