// Native helpers for claude-multi-instance.
// Compiled by PowerShell (Add-Type) on Windows PowerShell 5.1 / .NET Framework.
//
//  - WindowIdentity : gives the windows of one Claude process their own AppUserModelID,
//                     so the taskbar shows the profile's icon instead of Claude's.
//  - ShortcutIdentity: writes the same AppUserModelID into a .lnk file, so the pinned
//                     shortcut and the running window merge into a single taskbar button.
//  - IconFactory    : builds a multi-size .ico tinted with the profile color.

using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;

namespace ClaudeMultiInstance
{
    [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IPropertyStore
    {
        [PreserveSig] int GetCount(out uint count);
        [PreserveSig] int GetAt(uint index, out PropertyKey key);
        [PreserveSig] int GetValue(ref PropertyKey key, out PropVariant value);
        [PreserveSig] int SetValue(ref PropertyKey key, ref PropVariant value);
        [PreserveSig] int Commit();
    }

    [StructLayout(LayoutKind.Sequential, Pack = 4)]
    internal struct PropertyKey
    {
        public Guid FormatId;
        public uint PropertyId;
    }

    [StructLayout(LayoutKind.Explicit, Size = 24)]
    internal struct PropVariant
    {
        [FieldOffset(0)] public ushort VarType;
        [FieldOffset(8)] public IntPtr Pointer;
    }

    internal static class AppUserModel
    {
        // PKEY_AppUserModel_* : {9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3}
        static readonly Guid Fmt = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3");
        public const uint RelaunchCommand = 2, RelaunchIconResource = 3, RelaunchDisplayName = 4, Id = 5;
        const ushort VT_LPWSTR = 31;

        public static void Set(IPropertyStore store, uint pid, string value)
        {
            var key = new PropertyKey { FormatId = Fmt, PropertyId = pid };
            var pv = new PropVariant { VarType = VT_LPWSTR, Pointer = Marshal.StringToCoTaskMemUni(value) };
            try { Marshal.ThrowExceptionForHR(store.SetValue(ref key, ref pv)); }
            finally { Marshal.FreeCoTaskMem(pv.Pointer); }
        }

        public static string Get(IPropertyStore store, uint pid)
        {
            var key = new PropertyKey { FormatId = Fmt, PropertyId = pid };
            PropVariant pv;
            if (store.GetValue(ref key, out pv) != 0 || pv.VarType != VT_LPWSTR) return null;
            return Marshal.PtrToStringUni(pv.Pointer);
        }
    }

    public static class WindowIdentity
    {
        [DllImport("shell32.dll")]
        static extern int SHGetPropertyStoreForWindow(IntPtr hwnd, ref Guid riid, out IPropertyStore store);

        delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
        [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindowsProc callback, IntPtr lParam);
        [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
        [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hWnd);
        [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hWnd, uint cmd);
        const uint GW_OWNER = 4;

        static IEnumerable<IntPtr> TopLevelWindows(uint processId)
        {
            var list = new List<IntPtr>();
            EnumWindows((h, l) =>
            {
                uint pid;
                GetWindowThreadProcessId(h, out pid);
                if (pid == processId && IsWindowVisible(h) && GetWindow(h, GW_OWNER) == IntPtr.Zero) list.Add(h);
                return true;
            }, IntPtr.Zero);
            return list;
        }

        /// <summary>Applies the identity to every visible top-level window of the process.
        /// Returns the number of windows that were changed (already-tagged windows are skipped).</summary>
        public static int Apply(int processId, string appId, string iconPath, string relaunchCommand, string displayName)
        {
            int changed = 0;
            Guid iid = typeof(IPropertyStore).GUID;
            foreach (var hwnd in TopLevelWindows((uint)processId))
            {
                IPropertyStore store;
                if (SHGetPropertyStoreForWindow(hwnd, ref iid, out store) != 0 || store == null) continue;
                try
                {
                    if (AppUserModel.Get(store, AppUserModel.Id) == appId) continue;
                    // Relaunch properties must be set before the ID itself.
                    AppUserModel.Set(store, AppUserModel.RelaunchCommand, relaunchCommand);
                    AppUserModel.Set(store, AppUserModel.RelaunchIconResource, iconPath + ",0");
                    AppUserModel.Set(store, AppUserModel.RelaunchDisplayName, displayName);
                    AppUserModel.Set(store, AppUserModel.Id, appId);
                    changed++;
                }
                finally { Marshal.ReleaseComObject(store); }
            }
            return changed;
        }

        public static string[] Read(int processId)
        {
            var result = new List<string>();
            Guid iid = typeof(IPropertyStore).GUID;
            foreach (var hwnd in TopLevelWindows((uint)processId))
            {
                IPropertyStore store;
                if (SHGetPropertyStoreForWindow(hwnd, ref iid, out store) != 0 || store == null) continue;
                try { result.Add(AppUserModel.Get(store, AppUserModel.Id) ?? ""); }
                finally { Marshal.ReleaseComObject(store); }
            }
            return result.ToArray();
        }
    }

    public static class ShortcutIdentity
    {
        static readonly Guid CLSID_ShellLink = new Guid("00021401-0000-0000-C000-000000000046");
        const int STGM_READ = 0, STGM_READWRITE = 2;

        public static void SetAppId(string lnkPath, string appId)
        {
            object link = Activator.CreateInstance(Type.GetTypeFromCLSID(CLSID_ShellLink));
            try
            {
                ((IPersistFile)link).Load(lnkPath, STGM_READWRITE);
                var store = (IPropertyStore)link;
                AppUserModel.Set(store, AppUserModel.Id, appId);
                Marshal.ThrowExceptionForHR(store.Commit());
                ((IPersistFile)link).Save(null, true);
            }
            finally { Marshal.ReleaseComObject(link); }
        }

        public static string GetAppId(string lnkPath)
        {
            object link = Activator.CreateInstance(Type.GetTypeFromCLSID(CLSID_ShellLink));
            try
            {
                ((IPersistFile)link).Load(lnkPath, STGM_READ);
                return AppUserModel.Get((IPropertyStore)link, AppUserModel.Id);
            }
            finally { Marshal.ReleaseComObject(link); }
        }
    }

    public static class IconFactory
    {
        static readonly int[] Sizes = { 16, 20, 24, 32, 40, 48, 64, 128, 256 };

        /// <summary>Creates a tinted .ico. If basePng exists, its hue is replaced by the color's hue
        /// (saturation and brightness are kept, so the result keeps the original look).
        /// Otherwise a rounded tile with the profile's initial is drawn.</summary>
        public static void Create(string basePng, string hexColor, string initial, string icoPath, string previewPngPath)
        {
            Color color = ColorTranslator.FromHtml(hexColor);
            using (Bitmap master = (!string.IsNullOrEmpty(basePng) && File.Exists(basePng))
                                   ? Tint(basePng, color)
                                   : LetterTile(color, initial))
            {
                WriteIco(master, icoPath);
                if (!string.IsNullOrEmpty(previewPngPath)) master.Save(previewPngPath, ImageFormat.Png);
            }
        }

        /// <summary>Converts a PNG to a multi-size .ico, without tinting.</summary>
        public static void FromPng(string png, string icoPath)
        {
            using (var src = Image.FromFile(png))
            using (var master = Square256(src))
                WriteIco(master, icoPath);
        }

        static Bitmap Square256(Image source)
        {
            var bmp = new Bitmap(256, 256, PixelFormat.Format32bppArgb);
            using (var g = Graphics.FromImage(bmp))
            {
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                g.SmoothingMode = SmoothingMode.HighQuality;
                g.Clear(Color.Transparent);
                float scale = 256f / Math.Max(source.Width, source.Height);
                float w = source.Width * scale, h = source.Height * scale;
                g.DrawImage(source, (256 - w) / 2, (256 - h) / 2, w, h);
            }
            return bmp;
        }

        static Bitmap Tint(string basePng, Color target)
        {
            Bitmap bmp;
            using (var src = Image.FromFile(basePng)) bmp = Square256(src);
            float hue = target.GetHue() / 360f;
            var rect = new Rectangle(0, 0, bmp.Width, bmp.Height);
            BitmapData data = bmp.LockBits(rect, ImageLockMode.ReadWrite, PixelFormat.Format32bppArgb);
            int bytes = Math.Abs(data.Stride) * bmp.Height;
            byte[] px = new byte[bytes];
            Marshal.Copy(data.Scan0, px, 0, bytes);
            for (int i = 0; i < bytes; i += 4)
            {
                if (px[i + 3] == 0) continue;
                double h, s, v;
                RgbToHsv(px[i + 2], px[i + 1], px[i], out h, out s, out v);
                byte r, g, b;
                HsvToRgb(hue, s, v, out r, out g, out b);
                px[i] = b; px[i + 1] = g; px[i + 2] = r;
            }
            Marshal.Copy(px, 0, data.Scan0, bytes);
            bmp.UnlockBits(data);
            return bmp;
        }

        static Bitmap LetterTile(Color color, string initial)
        {
            var bmp = new Bitmap(256, 256, PixelFormat.Format32bppArgb);
            using (var g = Graphics.FromImage(bmp))
            using (var path = RoundedRect(new RectangleF(8, 8, 240, 240), 56))
            using (var fill = new SolidBrush(color))
            using (var font = new Font("Segoe UI Semibold", 130, FontStyle.Regular, GraphicsUnit.Pixel))
            using (var fmt = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
            {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
                g.Clear(Color.Transparent);
                g.FillPath(fill, path);
                string letter = string.IsNullOrEmpty(initial) ? "?" : initial.Substring(0, 1).ToUpperInvariant();
                g.DrawString(letter, font, Brushes.White, new RectangleF(0, 6, 256, 256), fmt);
            }
            return bmp;
        }

        static GraphicsPath RoundedRect(RectangleF r, float radius)
        {
            var p = new GraphicsPath();
            float d = radius * 2;
            p.AddArc(r.X, r.Y, d, d, 180, 90);
            p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
            p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
            p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
            p.CloseFigure();
            return p;
        }

        // ICO with PNG-compressed frames (supported since Windows Vista).
        static void WriteIco(Bitmap master, string icoPath)
        {
            var frames = new List<byte[]>();
            foreach (int size in Sizes)
            {
                using (var frame = new Bitmap(size, size, PixelFormat.Format32bppArgb))
                using (var g = Graphics.FromImage(frame))
                using (var ms = new MemoryStream())
                {
                    g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                    g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                    g.Clear(Color.Transparent);
                    g.DrawImage(master, 0, 0, size, size);
                    frame.Save(ms, ImageFormat.Png);
                    frames.Add(ms.ToArray());
                }
            }
            Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(icoPath)));
            using (var fs = new FileStream(icoPath, FileMode.Create, FileAccess.Write))
            using (var w = new BinaryWriter(fs))
            {
                w.Write((ushort)0); w.Write((ushort)1); w.Write((ushort)frames.Count);
                int offset = 6 + 16 * frames.Count;
                for (int i = 0; i < frames.Count; i++)
                {
                    int s = Sizes[i];
                    w.Write((byte)(s >= 256 ? 0 : s)); w.Write((byte)(s >= 256 ? 0 : s));
                    w.Write((byte)0); w.Write((byte)0);
                    w.Write((ushort)1); w.Write((ushort)32);
                    w.Write(frames[i].Length); w.Write(offset);
                    offset += frames[i].Length;
                }
                foreach (var f in frames) w.Write(f);
            }
        }

        static void RgbToHsv(byte r8, byte g8, byte b8, out double h, out double s, out double v)
        {
            double r = r8 / 255.0, g = g8 / 255.0, b = b8 / 255.0;
            double max = Math.Max(r, Math.Max(g, b)), min = Math.Min(r, Math.Min(g, b)), d = max - min;
            v = max; s = max == 0 ? 0 : d / max; h = 0;
            if (d == 0) return;
            if (max == r) h = ((g - b) / d) % 6;
            else if (max == g) h = (b - r) / d + 2;
            else h = (r - g) / d + 4;
            h /= 6; if (h < 0) h += 1;
        }

        static void HsvToRgb(double h, double s, double v, out byte r, out byte g, out byte b)
        {
            int i = (int)Math.Floor(h * 6) % 6;
            double f = h * 6 - Math.Floor(h * 6);
            double p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
            double rr, gg, bb;
            switch (i)
            {
                case 0: rr = v; gg = t; bb = p; break;
                case 1: rr = q; gg = v; bb = p; break;
                case 2: rr = p; gg = v; bb = t; break;
                case 3: rr = p; gg = q; bb = v; break;
                case 4: rr = t; gg = p; bb = v; break;
                default: rr = v; gg = p; bb = q; break;
            }
            r = (byte)Math.Round(rr * 255); g = (byte)Math.Round(gg * 255); b = (byte)Math.Round(bb * 255);
        }
    }
}
