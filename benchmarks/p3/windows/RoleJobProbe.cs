using System;
using System.Diagnostics;
using System.IO;
using Mana.P3;

// Synthetic local Windows contract. Never starts an agent or accepts alternate credentials.
internal static class RoleJobProbe {
    public static int Main(string[] args) {
        var fixture = Path.GetFullPath(args[1]);
        var start = new ProcessStartInfo(args[0], "\"" + Path.Combine(fixture,"parent.cjs") + "\"");
        start.WorkingDirectory = fixture;
        start.UseShellExecute = false;
        start.CreateNoWindow = true;
        start.RedirectStandardInput = start.RedirectStandardOutput = start.RedirectStandardError = true;
        var completed = RoleJob.Run(start, "complete", 10);
        if (completed.Exit != 0 || completed.Processes < 2 || !File.Exists(Path.Combine(fixture,"complete"))) {
            Console.Error.WriteLine("exit={0} jobProcesses={1} marker={2}",completed.Exit,completed.Processes,File.Exists(Path.Combine(fixture,"complete")));return 1;
        }
        try { RoleJob.Run(start,"timeout",2); return 2; }
        catch (TimeoutException) { }
        int pid = int.Parse(File.ReadAllText(Path.Combine(fixture,"timeout.pid")));
        try { using (var child=Process.GetProcessById(pid)) { if (!child.HasExited) return 3; } }
        catch (ArgumentException) { }
        Console.WriteLine("drained and timed-out");
        return 0;
    }
}
