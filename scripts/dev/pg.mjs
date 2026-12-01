const { printGate } = await import(new URL("../../src/lib/workspace/gates.js", import.meta.url));
for (const n of ["octoprint.upload_and_print","moonraker.gcode_script","printer.gcode.script","octoprint.set_bed_target","octoprint.set_tool_target","klipper.printer_command","octoprint.select_file","octoprint.load_and_print","moonraker.print_file","octoprint.send_gcode","bambu.set_nozzle","prusa.cancel_print","octoprint.connect_printer","octoprint.start_job","octoprint.job","octoprint.set_fan_speed","octoprint.home_axes","bambu.print","get_and_start"]) {
  console.log(n.padEnd(32), printGate(n, {}, "X", "octoprint printer") ? "ASKS" : "no card");
}
console.log("job command", !!printGate("octoprint.job", {command:"start"}, "X","octoprint"));
console.log("select_file print true", !!printGate("octoprint.select_file", {print:"true"}, "X","octoprint"));
console.log("about unrelated", !!printGate("start_print", {}, "X","Home Assistant smart plug server"));
