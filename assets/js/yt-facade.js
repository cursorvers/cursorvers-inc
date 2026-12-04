(function () {
  "use strict";

  var ID_RE = /^[A-Za-z0-9_-]{11}$/;

  document.addEventListener("click", function (event) {
    var button = event.target.closest("button.yt-facade[data-yt-id]");
    if (!button) {
      return;
    }

    var id = button.getAttribute("data-yt-id");
    if (!ID_RE.test(id)) {
      return;
    }

    var protocol = window.location.protocol;
    if (protocol === "http:" || protocol === "https:") {
      var iframe = document.createElement("iframe");
      iframe.setAttribute(
        "src",
        "https://www.youtube-nocookie.com/embed/" + id + "?autoplay=1"
      );
      iframe.setAttribute("title", button.getAttribute("data-yt-title") || "");
      iframe.setAttribute("allow", "autoplay; encrypted-media; picture-in-picture");
      iframe.setAttribute("allowfullscreen", "");
      iframe.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
      button.replaceWith(iframe);
      iframe.focus();
    } else {
      window.open("https://youtu.be/" + id, "_blank", "noopener,noreferrer");
    }
  });
})();
