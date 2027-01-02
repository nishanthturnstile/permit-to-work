// Reload the interrupted navigation, including any alert fragment. Following a
// same-page fragment link alone would leave the offline document in place.
if (window.location.pathname !== "/offline.html") {
  document.getElementById("check-connection")?.addEventListener("click", (event) => {
    event.preventDefault();
    window.location.reload();
  });
}
