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
            if (!mutex.WaitOne(0)) {
                EventWaitHandle existing;
                if(EventWaitHandle.TryOpenExisting(@"Local\AgroMaxShowWorkspace",out existing))
                    using(existing) existing.Set();
                return;
            }
            try { Launch(); }
            catch (Exception error)
            {
                MessageBox.Show(error.Message, "AgroMax OS", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }
    }

    private static string VisionAsset(string home, string app, string name)
    {
        var local = Path.Combine(home, name);
        return File.Exists(local) ? local : Path.Combine(app, "vision-assets", name);
    }

    private static void Launch()
    {
        var root = AppDomain.CurrentDomain.BaseDirectory;
        var app = Path.Combine(root, "workspace");
        var desktop = Path.Combine(root, "desktop", "bin", "AgroMax-QGroundControl.exe");
        var seedUrl = Environment.GetEnvironmentVariable("AGROMAX_DESKTOP_SEED_URL");
        var seedObjects = Environment.GetEnvironmentVariable("AGROMAX_DESKTOP_SEED_OBJECTS");
        var seedMode = !String.IsNullOrWhiteSpace(seedUrl);
        if (seedMode) {
            Uri uri;
            if (!Uri.TryCreate(seedUrl, UriKind.Absolute, out uri) || uri.Scheme != "postgresql" || uri.Host != "127.0.0.1" ||
                !System.Text.RegularExpressions.Regex.IsMatch(uri.AbsolutePath, @"^/agromax_seed_[a-z0-9_]+$") ||
                !String.IsNullOrEmpty(uri.Query) || !String.IsNullOrEmpty(uri.Fragment) ||
                String.IsNullOrWhiteSpace(seedObjects) || !Directory.Exists(seedObjects))
                throw new InvalidOperationException("SQL laboratuvarı yerel ve yalıtılmış bir AgroMax örnek veritabanı gerektirir.");
        }
        var data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "AgroMax", seedMode ? "SQL Laboratuvarı" : "Aşama 5");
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
        var tradeSettings = new System.Collections.Generic.HashSet<string>(StringComparer.OrdinalIgnoreCase) {
            "AGROMAX_TRADE_VERIFY_URL", "AGROMAX_TRADE_VERIFY_TOKEN", "AGROMAX_TRADE_REVIEWERS",
            "AGROMAX_RESEND_API_KEY", "AGROMAX_MAIL_FROM",
            "AGROMAX_FILIZ_ENABLED", "AGROMAX_FILIZ_PROVIDER", "AGROMAX_FILIZ_MODEL",
            "AGROMAX_TRADE_DOCUMENT_STORAGE", "AGROMAX_SUPABASE_BUCKET", "AGROMAX_SUPABASE_S3_ENDPOINT",
            "AGROMAX_SUPABASE_S3_REGION", "AGROMAX_SUPABASE_S3_KEY_ID", "AGROMAX_SUPABASE_S3_SECRET"
        };
        var keys = new System.Collections.Generic.List<string>();
        foreach (string key in info.EnvironmentVariables.Keys)
            if (!tradeSettings.Contains(key) && (key.StartsWith("AGROMAX_", StringComparison.OrdinalIgnoreCase) ||
                key.StartsWith("VERCEL", StringComparison.OrdinalIgnoreCase) ||
                key.StartsWith("WORKFLOW_", StringComparison.OrdinalIgnoreCase))) keys.Add(key);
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
        info.EnvironmentVariables["AGROMAX_DESKTOP_SAMPLE"] = seedMode ? "false" : "true";
        if (seedMode) {
            info.EnvironmentVariables["AGROMAX_SQL_LAB"] = "1";
            info.EnvironmentVariables["AGROMAX_DATABASE_URL"] = seedUrl;
            info.EnvironmentVariables["AGROMAX_POSTGRES_DRIVER"] = "pg";
            info.EnvironmentVariables["AGROMAX_LOCAL_OBJECT_DIR"] = Path.GetFullPath(seedObjects);
            info.EnvironmentVariables["AGROMAX_VISION_FIXTURE"] = "true";
        }
        info.EnvironmentVariables["AGROMAX_FIELD_LEARNING_ENABLED"] = "true";
        info.EnvironmentVariables["AGROMAX_WATER_PILOT_ENABLED"] = "true";
        info.EnvironmentVariables["AGROMAX_TERRA_BRAIN_ENABLED"] = "true";
        info.EnvironmentVariables["AGROMAX_TERRA_BRAIN_DEMO"] = "true";
        var visionHome = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "AgroMax", "Goruntu-Pilotu");
        var python = Path.Combine(visionHome, "python", "Scripts", "python.exe");
        var multiPython = Path.Combine(visionHome, "python-multitask", "Scripts", "python.exe");
        if (File.Exists(Path.Combine(visionHome, "python-multitask", "ready.flag"))) python = multiPython;
        var weights = VisionAsset(visionHome, app, "mobilenetv3-small.safetensors");
        var bundledPython = Path.Combine(app, "vision-runtime", "python.exe");
        if (File.Exists(bundledPython)) python = bundledPython;
        var manifestUrl = Environment.GetEnvironmentVariable("AGROMAX_VISION_MANIFEST_URL");
        var manifestKey = Environment.GetEnvironmentVariable("AGROMAX_VISION_MANIFEST_PUBLIC_KEY");
        var releaseConfig = Path.Combine(app, "vision-release.txt");
        if (File.Exists(releaseConfig)) {
            var lines = File.ReadAllLines(releaseConfig);
            if (lines.Length == 2) {
                manifestUrl = lines[0];
                manifestKey = lines[1];
            }
        }
        var configuredModels = !String.IsNullOrWhiteSpace(manifestUrl) && !String.IsNullOrWhiteSpace(manifestKey);
        var vision = File.Exists(python) && (File.Exists(bundledPython) || File.Exists(weights) || configuredModels) && File.Exists(Path.Combine(app, "worker/vision/serve.py"));
        if (vision) {
            info.EnvironmentVariables["AGROMAX_VISION_ENABLED"] = "true";
            info.EnvironmentVariables["AGROMAX_VISION_WORKER_TOKEN"] = Guid.NewGuid().ToString("N") + Guid.NewGuid().ToString("N");
        }
        var workers = new System.Collections.Generic.List<Process>();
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
                if (vision) foreach (var role in new[] { "infer", "train" }) {
                    var worker = new ProcessStartInfo(python, "worker/vision/serve.py");
                    worker.WorkingDirectory = app;
                    worker.UseShellExecute = false;
                    worker.CreateNoWindow = true;
                    worker.EnvironmentVariables.Remove("PYTHONPATH");
                    worker.EnvironmentVariables.Remove("PYTHONHOME");
                    worker.EnvironmentVariables["PYTHONNOUSERSITE"] = "1";
                    worker.EnvironmentVariables["AGROMAX_VISION_WORKER_TOKEN"] = info.EnvironmentVariables["AGROMAX_VISION_WORKER_TOKEN"];
                    worker.EnvironmentVariables["AGROMAX_LOCAL_OBJECT_DIR"] = info.EnvironmentVariables["AGROMAX_LOCAL_OBJECT_DIR"];
                    worker.EnvironmentVariables["AGROMAX_VISION_API"] = origin;
                    worker.EnvironmentVariables["AGROMAX_VISION_WEIGHTS"] = weights;
                    worker.EnvironmentVariables["AGROMAX_DINO_LARGE"] = VisionAsset(visionHome, app, "dinov2-large.safetensors");
                    worker.EnvironmentVariables["AGROMAX_DINO_LARGE_SHA256"] = "0424a5d1b515278cba3c6640ccbeaacc41de59d3a93df0dd5e494285eea2b355";
                    var largeDirectML = VisionAsset(visionHome, app, "dinov2-large-fp16.onnx");
                    if (File.Exists(largeDirectML)) {
                        worker.EnvironmentVariables["AGROMAX_DINO_LARGE_DML"] = largeDirectML;
                        worker.EnvironmentVariables["AGROMAX_DINO_LARGE_DML_SHA256"] = "486aed2a325af9ea96a28086f787cf0e3568a2ee7c3db0df8ff6c97d2169ec94";
                    }
                    worker.EnvironmentVariables["AGROMAX_DINO_BASE"] = VisionAsset(visionHome, app, "dinov2-base.safetensors");
                    worker.EnvironmentVariables["AGROMAX_DINO_BASE_SHA256"] = "55cbb5d887b336d430e649c277b85a1429e724871f9d02ac16203235886d8c7b";
                    var baseDirectML = VisionAsset(visionHome, app, "dinov2-base-fp16.onnx");
                    if (File.Exists(baseDirectML)) {
                        worker.EnvironmentVariables["AGROMAX_DINO_BASE_DML"] = baseDirectML;
                        worker.EnvironmentVariables["AGROMAX_DINO_BASE_DML_SHA256"] = "817da6e8f3d712f51fea237d991d2cddb426a6a2ef8a965f31262e56c52d5605";
                    }
                    if (configuredModels) {
                        worker.EnvironmentVariables["AGROMAX_VISION_MANIFEST_URL"] = manifestUrl;
                        worker.EnvironmentVariables["AGROMAX_VISION_MANIFEST_PUBLIC_KEY"] = manifestKey;
                    }
                    foreach (var key in new[] { "GOOGLE_GENERATIVE_AI_API_KEY", "GEMINI_API_KEY", "AI_GATEWAY_API_KEY", "OPENAI_API_KEY", "VERCEL_OIDC_TOKEN", "SENTINEL_CLIENT_ID", "SENTINEL_CLIENT_SECRET" })
                        worker.EnvironmentVariables.Remove(key);
                    worker.EnvironmentVariables["AGROMAX_VISION_MODEL_CACHE"] = Path.Combine(visionHome, "models");
                    if (File.Exists(VisionAsset(visionHome, app, "rf-detr-small.pth")))
                        worker.EnvironmentVariables["AGROMAX_RFDETR_SMALL"] = VisionAsset(visionHome, app, "rf-detr-small.pth");

                    if (!File.Exists(worker.EnvironmentVariables["AGROMAX_DINO_LARGE"]) &&
                         File.Exists(worker.EnvironmentVariables["AGROMAX_DINO_BASE"]))
                        worker.EnvironmentVariables["AGROMAX_DINO_PREFERRED"] = "dinov2-base";
                    worker.EnvironmentVariables["AGROMAX_VISION_ROLE"] = role;
                    worker.EnvironmentVariables["AGROMAX_VISION_HEALTH_PORT"] = role == "infer" ? "5198" : "5199";
                    workers.Add(Process.Start(worker));
                }
                var shell = new ProcessStartInfo(desktop);
                shell.WorkingDirectory = Path.GetDirectoryName(desktop);
                shell.UseShellExecute = false;
                shell.EnvironmentVariables["AGROMAX_DESKTOP_LOCAL"] = "1";
                if(seedMode) {
                    using (var window = Process.Start(shell)) window.WaitForExit();
                } else {
                    using(var show=new EventWaitHandle(false,EventResetMode.AutoReset,@"Local\AgroMaxShowWorkspace"))
                    using(var stopHost=new EventWaitHandle(false,EventResetMode.AutoReset,@"Local\AgroMaxStopBackground"))
                    using(var tray=new NotifyIcon())
                    using(var menu=new ContextMenuStrip())
                    using(var icon=System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath)) {
                        Process window=Process.Start(shell);
                        bool quit=false;
                        tray.Icon=icon;
                        tray.Text="AgroMax | Arka plan taraması";
                        tray.ContextMenuStrip=menu;
                        menu.Items.Add("AgroMax'ı aç",null,(s,e)=>show.Set());
                        menu.Items.Add("Arka plan taramasını durdur ve çık",null,(s,e)=>{
                            if(!window.HasExited)window.CloseMainWindow();
                            quit=true;
                        });
                        tray.DoubleClick+=(s,e)=>show.Set();
                        tray.Visible=true;
                        try {
                            while(!backend.HasExited && !(quit && window.HasExited)){
                                Application.DoEvents();
                                if(stopHost.WaitOne(0) && window.HasExited)quit=true;
                                if(show.WaitOne(150) && window.HasExited && !quit){
                                    window.Dispose();
                                    window=Process.Start(shell);
                                }
                            }
                        } finally {
                            tray.Visible=false;
                            window.Dispose();
                        }
                    }
                }
            }
            finally
            {
                foreach (var worker in workers) {
                    if (!worker.HasExited) {
                        var stop = new ProcessStartInfo("taskkill.exe", "/PID " + worker.Id + " /T /F");
                        stop.UseShellExecute = false;
                        stop.CreateNoWindow = true;
                        using (var command = Process.Start(stop)) command.WaitForExit();
                    }
                    worker.Dispose();
                }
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
