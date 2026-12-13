using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Threading;
using System.Windows.Forms;

internal static class AgroMaxLauncher
{
    [STAThread]
    private static void Main()
    {
        using (var mutex = new Mutex(false, @"Local\AgroMaxDesktopBundle"))
        {
            if (!mutex.WaitOne(0)) return;
            try { Launch(); }
            catch (Exception error)
            {
                MessageBox.Show(error.Message, "AgroMax OS", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }
    }

    private static void Launch()
    {
        var root = AppDomain.CurrentDomain.BaseDirectory;
        var app = Path.Combine(root, "workspace");
        var desktop = Path.Combine(root, "desktop", "bin", "AgroMax-QGroundControl.exe");
        var data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "AgroMax", "Aşama 5");
        Directory.CreateDirectory(data);
        var port = new TcpListener(IPAddress.Loopback, 5173);
        try { port.Start(); }
        catch (SocketException) { throw new InvalidOperationException("5173 numaralı yerel port kullanımda. Açık geliştirme sunucusunu kapatıp AgroMax OS'u yeniden aç."); }
        finally { port.Stop(); }

        var info = new ProcessStartInfo(Path.Combine(app, "node.exe"), @".output\server\index.mjs");
        info.WorkingDirectory = app;
        info.UseShellExecute = false;
        info.CreateNoWindow = true;
        info.RedirectStandardOutput = true;
        info.RedirectStandardError = true;
        var keys = new System.Collections.Generic.List<string>();
        foreach (string key in info.EnvironmentVariables.Keys)
            if (key.StartsWith("AGROMAX_", StringComparison.OrdinalIgnoreCase) ||
                key.StartsWith("VERCEL", StringComparison.OrdinalIgnoreCase) ||
                key.StartsWith("WORKFLOW_", StringComparison.OrdinalIgnoreCase)) keys.Add(key);
        foreach (var key in keys) info.EnvironmentVariables.Remove(key);
        info.EnvironmentVariables.Remove("DATABASE_URL");
        info.EnvironmentVariables.Remove("NODE_OPTIONS");
        const string origin = "http://127.0.0.1:5173";
        info.EnvironmentVariables["HOST"] = "127.0.0.1";
        info.EnvironmentVariables["PORT"] = "5173";
        info.EnvironmentVariables["AGROMAX_APP_URL"] = origin;
        info.EnvironmentVariables["AGROMAX_DESKTOP_LOCAL"] = "1";
        info.EnvironmentVariables["AGROMAX_REHEARSAL_ARCHIVE"] = data;
        info.EnvironmentVariables["AGROMAX_AUTH_SECRET"] = Secret(data);
        info.EnvironmentVariables["AGROMAX_LOCAL_DATA_DIR"] = Path.Combine(data, "postgres");
        info.EnvironmentVariables["AGROMAX_LOCAL_OBJECT_DIR"] = Path.Combine(data, "objects");
        info.EnvironmentVariables["WORKFLOW_LOCAL_DATA_DIR"] = Path.Combine(data, "workflow");
        info.EnvironmentVariables["WORKFLOW_TARGET_WORLD"] = "local";
        info.EnvironmentVariables["WORKFLOW_LOCAL_BASE_URL"] = origin;
        info.EnvironmentVariables["AGROMAX_DESKTOP_SAMPLE"] = "true";
        info.EnvironmentVariables["AGROMAX_FIELD_LEARNING_ENABLED"] = "true";
        info.EnvironmentVariables["AGROMAX_WATER_PILOT_ENABLED"] = "true";
        info.EnvironmentVariables["AGROMAX_TERRA_BRAIN_ENABLED"] = "true";
        info.EnvironmentVariables["AGROMAX_TERRA_BRAIN_DEMO"] = "true";
        var logfile = Path.Combine(data, "workspace.log");
        using (var log = TextWriter.Synchronized(new StreamWriter(logfile, false) { AutoFlush = true }))
        using (var backend = Process.Start(info))
        {
            try
            {
                backend.OutputDataReceived += (sender, args) => { if (args.Data != null) log.WriteLine(args.Data); };
                backend.ErrorDataReceived += (sender, args) => { if (args.Data != null) log.WriteLine(args.Data); };
                backend.BeginOutputReadLine();
                backend.BeginErrorReadLine();
                var deadline = DateTime.UtcNow.AddSeconds(40);
                bool ready = false;
                while (!backend.HasExited && DateTime.UtcNow < deadline)
                {
                    try
                    {
                        using (var client = new WebClient()) ready = client.DownloadString(origin + "/api/runtime").Contains("\"runtime\":\"commercial\"");
                    }
                    catch (WebException) {}
                    if (ready) break;
                    Thread.Sleep(400);
                }
                if (!ready) throw new InvalidOperationException("Yerel çalışma alanı başlatılamadı. Günlük: " + logfile);
                var shell = new ProcessStartInfo(desktop);
                shell.WorkingDirectory = Path.GetDirectoryName(desktop);
                shell.UseShellExecute = false;
                shell.EnvironmentVariables["AGROMAX_DESKTOP_LOCAL"] = "1";
                using (var window = Process.Start(shell)) window.WaitForExit();
            }
            finally
            {
                if (!backend.HasExited) backend.Kill();
                backend.WaitForExit();
            }
        }
    }

    private static string Secret(string data)
    {
        var path = Path.Combine(data, "local-session-key");
        if (!File.Exists(path))
        {
            var bytes = new byte[48];
            using (var random = RandomNumberGenerator.Create()) random.GetBytes(bytes);
            File.WriteAllText(path, Convert.ToBase64String(bytes));
        }
        return File.ReadAllText(path).Trim();
    }
}
