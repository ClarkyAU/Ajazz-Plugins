// Stands in for nvidia-smi in tests: prints the queried fields in a loop.
const q = process.argv.find((a) => a.startsWith("--query-gpu=")).slice(12).split(",");
const vals = {
  "pci.bus_id": () => "00000000:01:00.0",
  "temperature.gpu": () => Math.round(55 + 10 * Math.sin(Date.now() / 3000)),
  "power.draw": () => (60 + 40 * Math.random()).toFixed(2),
  "power.limit": () => "120.00",
  "fan.speed": () => "[N/A]",
  "clocks.gr": () => "1708",
  "clocks.mem": () => "4006",
};
const line = () => console.log(q.map((f) => vals[f]()).join(", "));
line();
setInterval(line, 300);
