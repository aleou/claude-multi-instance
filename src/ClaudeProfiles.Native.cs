// Native helpers for claude-multi-instance.
// Compiled by PowerShell (Add-Type) on Windows PowerShell 5.1 / .NET Framework.
//
//  - WindowIdentity : gives the windows of one Claude process their own AppUserModelID,
//                     so the taskbar shows the profile's icon instead of Claude's.
//  - ShortcutIdentity: writes the same AppUserModelID into a .lnk file, so the pinned
//                     shortcut and the running window merge into a single taskbar button.
//  - IconFactory    : builds a multi-size .ico tinted with the profile color.
//  - ExeIcon        : reads Claude's app icon (256 px) out of claude.exe.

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

        /// <summary>Creates a tinted .ico. If basePng exists, Claude's icon is recolored with the profile
        /// color (see Tint). Otherwise a rounded tile with the profile's initial is drawn.</summary>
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

        /// <summary>Recolors Claude's app icon (a rounded orange tile with a light gradient and a white glyph):
        /// the orange becomes the profile color, the glyph stays white. Each pixel is split by how saturated it
        /// is compared to the tile's average orange: the colored part takes the profile color, shaded like the
        /// original gradient; the rest stays white. Shape, rounded corners and anti-aliasing are kept.</summary>
        static Bitmap Tint(string basePng, Color target)
        {
            Bitmap bmp;
            using (var src = Image.FromFile(basePng)) bmp = Square256(src);
            var rect = new Rectangle(0, 0, bmp.Width, bmp.Height);
            BitmapData data = bmp.LockBits(rect, ImageLockMode.ReadWrite, PixelFormat.Format32bppArgb);
            int bytes = Math.Abs(data.Stride) * bmp.Height;
            byte[] px = new byte[bytes];
            Marshal.Copy(data.Scan0, px, 0, bytes);

            // Reference: the average of the tile's opaque, saturated pixels.
            double sumS = 0, sumV = 0; int n = 0;
            for (int i = 0; i < bytes; i += 4)
            {
                if (px[i + 3] < 250) continue;
                double s, v; SatVal(px[i + 2], px[i + 1], px[i], out s, out v);
                if (s < 0.35) continue;
                sumS += s; sumV += v; n++;
            }
            double refS = n > 0 ? sumS / n : 0.6, refV = n > 0 ? sumV / n : 0.85;

            double[] tile = { target.R, target.G, target.B };
            double luma = (0.2126 * target.R + 0.7152 * target.G + 0.0722 * target.B) / 255;
            bool darkGlyph = luma > 0.75;   // on a very light color a white glyph would vanish

            for (int i = 0; i < bytes; i += 4)
            {
                if (px[i + 3] == 0) continue;
                double s, v; SatVal(px[i + 2], px[i + 1], px[i], out s, out v);
                double w = Math.Min(1, s / refS);             // 1 = tile, 0 = glyph
                double shade = v / refV;                       // keeps the tile's gradient
                double glyphLevel = darkGlyph ? 40 : 255 * v;
                for (int k = 0; k < 3; k++)
                {
                    double c = Math.Min(255, tile[k] * shade);
                    px[i + 2 - k] = (byte)Math.Round(glyphLevel * (1 - w) + c * w);   // BGRA in memory
                }
            }
            Marshal.Copy(px, 0, data.Scan0, bytes);
            bmp.UnlockBits(data);
            return bmp;
        }

        static void SatVal(byte r, byte g, byte b, out double s, out double v)
        {
            int max = Math.Max(r, Math.Max(g, b)), min = Math.Min(r, Math.Min(g, b));
            v = max / 255.0; s = max == 0 ? 0 : (max - min) / (double)max;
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

        [DllImport("shell32.dll")]
        static extern void SHChangeNotify(int eventId, uint flags, IntPtr item1, IntPtr item2);

        /// <summary>Tells Explorer that icons changed, so shortcuts and the taskbar drop their cached copy.</summary>
        public static void NotifyShell()
        {
            SHChangeNotify(0x08000000 /* SHCNE_ASSOCCHANGED */, 0 /* SHCNF_IDLIST */, IntPtr.Zero, IntPtr.Zero);
        }
    }

    /// <summary>Reads the application icon embedded in an .exe.</summary>
    public static class ExeIcon
    {
        const uint LoadAsDataFile = 0x2, LoadAsImageResource = 0x20;
        static readonly IntPtr RtIcon = (IntPtr)3, RtGroupIcon = (IntPtr)14;

        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        static extern IntPtr LoadLibraryEx(string file, IntPtr reserved, uint flags);
        [DllImport("kernel32.dll")] static extern bool FreeLibrary(IntPtr module);
        [DllImport("kernel32.dll")] static extern IntPtr FindResource(IntPtr module, IntPtr name, IntPtr type);
        [DllImport("kernel32.dll")] static extern IntPtr LoadResource(IntPtr module, IntPtr res);
        [DllImport("kernel32.dll")] static extern IntPtr LockResource(IntPtr data);
        [DllImport("kernel32.dll")] static extern uint SizeofResource(IntPtr module, IntPtr res);
        delegate bool EnumNamesProc(IntPtr module, IntPtr type, IntPtr name, IntPtr param);
        [DllImport("kernel32.dll")] static extern bool EnumResourceNames(IntPtr module, IntPtr type, EnumNamesProc proc, IntPtr param);

        static byte[] Read(IntPtr module, IntPtr name, IntPtr type)
        {
            IntPtr res = FindResource(module, name, type);
            if (res == IntPtr.Zero) return null;
            var bytes = new byte[SizeofResource(module, res)];
            Marshal.Copy(LockResource(LoadResource(module, res)), bytes, 0, bytes.Length);
            return bytes;
        }

        /// <summary>Saves the largest frame of the exe's first icon to outPath. Returns false when the exe
        /// has no icon or that frame is not stored as PNG (Windows stores 256 px frames as PNG).</summary>
        public static bool ExtractLargestPng(string exePath, string outPath)
        {
            IntPtr module = LoadLibraryEx(exePath, IntPtr.Zero, LoadAsDataFile | LoadAsImageResource);
            if (module == IntPtr.Zero) return false;
            try
            {
                IntPtr group = IntPtr.Zero;
                EnumResourceNames(module, RtGroupIcon, (m, t, name, p) => { group = name; return false; }, IntPtr.Zero);
                byte[] dir = group == IntPtr.Zero ? null : Read(module, group, RtGroupIcon);
                if (dir == null || dir.Length < 6) return false;
                // GRPICONDIR: 6-byte header, then 14-byte entries (width, height, ..., ushort id at +12)
                int count = BitConverter.ToUInt16(dir, 4), bestSize = 0, bestId = -1;
                for (int i = 0; i < count && 6 + i * 14 + 14 <= dir.Length; i++)
                {
                    int o = 6 + i * 14, size = dir[o] == 0 ? 256 : dir[o];
                    if (size > bestSize) { bestSize = size; bestId = BitConverter.ToUInt16(dir, o + 12); }
                }
                if (bestId < 0) return false;
                byte[] png = Read(module, (IntPtr)bestId, RtIcon);
                byte[] signature = { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A };
                if (png == null || png.Length < signature.Length) return false;
                for (int i = 0; i < signature.Length; i++) if (png[i] != signature[i]) return false;
                File.WriteAllBytes(outPath, png);
                return true;
            }
            finally { FreeLibrary(module); }
        }
    }
}
