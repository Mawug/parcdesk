// ParcDesk Assistance – application des postes (Windows 10/11, .NET Framework 4)
// © 2026 Dav Mawugbe – tous droits réservés.
//
// Agents : messages diffusés au premier plan (accusé de lecture), « Signaler un problème », « Mes demandes ».
// Superviseurs / responsables : diffuser un message, suivre ses messages, tickets du site, créer un ticket.
//
// Configuration (serveur=… / cle=…) cherchée dans cet ordre :
//   --config <fichier>, ParcDesk-Assistance.config à côté de l'exe, %LOCALAPPDATA%\ParcDesk, %ProgramData%\ParcDesk.
// Lancé depuis un dossier quelconque (téléchargement), l'exe propose de s'installer pour la session Windows ;
// lancé depuis un partage réseau (NETLOGON, GPO), il démarre directement.

using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Linq;
using System.Management;
using System.Media;
using System.Net;
using System.Reflection;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

[assembly: AssemblyTitle("ParcDesk Assistance")]
[assembly: AssemblyDescription("ParcDesk Assistance : messages, assistance informatique, espace superviseur")]
[assembly: AssemblyCompany("Dav Mawugbe")]
[assembly: AssemblyProduct("ParcDesk")]
[assembly: AssemblyCopyright("© 2026 Dav Mawugbe – tous droits réservés")]
[assembly: AssemblyVersion("3.3.0.0")]
[assembly: AssemblyFileVersion("3.3.0.0")]

namespace ParcDesk
{
    // ================================================================ Journal local (diagnostic)
    static class Journal
    {
        public static string Dossier { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ParcDesk"); } }
        public static string Fichier { get { return Path.Combine(Dossier, "journal.log"); } }
        static readonly object verrou = new object();
        public static void Ecrire(string texte)
        {
            try
            {
                lock (verrou)
                {
                    Directory.CreateDirectory(Dossier);
                    var fi = new FileInfo(Fichier);
                    if (fi.Exists && fi.Length > 512 * 1024) File.Delete(Fichier);
                    File.AppendAllText(Fichier, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "  " + texte + Environment.NewLine, Encoding.UTF8);
                }
            }
            catch { }
        }
    }

    // ================================================================ Configuration
    static class Config
    {
        public const string Version = "3.3.0";
        public const string NomFichier = "ParcDesk-Assistance.config";
        public static string Serveur = "";
        public static string Cle = "";
        public static string Fichier = "";

        public static string DossierExe { get { return AppDomain.CurrentDomain.BaseDirectory; } }
        public static string FichierUtilisateur { get { return Path.Combine(Journal.Dossier, NomFichier); } }

        public static bool Valide { get { return Serveur.Length > 0 && Cle.Length > 0; } }

        public static bool Lire(string chemin, out string serveur, out string cle)
        {
            serveur = ""; cle = "";
            try
            {
                if (string.IsNullOrEmpty(chemin) || !File.Exists(chemin)) return false;
                foreach (var ligne in File.ReadAllLines(chemin, Encoding.UTF8))
                {
                    var l = ligne.Trim();
                    if (l.Length == 0 || l.StartsWith("#") || l.StartsWith(";")) continue;
                    int i = l.IndexOf('=');
                    if (i <= 0) continue;
                    var k = l.Substring(0, i).Trim().ToLowerInvariant();
                    var v = l.Substring(i + 1).Trim();
                    if (k == "serveur") serveur = NormaliserServeur(v) ?? "";
                    if (k == "cle") cle = v;
                }
                return serveur.Length > 0 && cle.Length > 0;
            }
            catch (Exception ex) { Journal.Ecrire("Lecture de " + chemin + " impossible : " + ex.Message); return false; }
        }

        public static bool Charger(string explicite)
        {
            var candidats = new List<string>();
            if (!string.IsNullOrEmpty(explicite)) candidats.Add(explicite);
            candidats.Add(Path.Combine(DossierExe, NomFichier));
            candidats.Add(FichierUtilisateur);
            candidats.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "ParcDesk", NomFichier));
            foreach (var c in candidats)
            {
                string s, k;
                if (Lire(c, out s, out k)) { Serveur = s; Cle = k; Fichier = c; return true; }
            }
            return false;
        }

        public static void Enregistrer(string serveur, string cle, string chemin)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(chemin));
            File.WriteAllText(chemin, "# ParcDesk Assistance – configuration du poste\r\nserveur=" + serveur + "\r\ncle=" + cle + "\r\n", new UTF8Encoding(false));
            Serveur = serveur; Cle = cle; Fichier = chemin;
        }

        // « 192.168.10.9 », « 192.168.10.9:3100 » ou « http://192.168.10.9:3100/ » → http://192.168.10.9:3100
        public static string NormaliserServeur(string saisie)
        {
            var s = (saisie ?? "").Trim().TrimEnd('/');
            if (s.Length == 0) return null;
            if (!s.StartsWith("http://", StringComparison.OrdinalIgnoreCase) && !s.StartsWith("https://", StringComparison.OrdinalIgnoreCase)) s = "http://" + s;
            Uri u;
            if (!Uri.TryCreate(s, UriKind.Absolute, out u) || u.Host.Length == 0 || u.AbsolutePath.Length > 1 || u.Query.Length > 0) return null;
            bool portSaisi = s.Substring(s.IndexOf("//") + 2).Contains(":");
            int port = portSaisi ? u.Port : 3100;
            return u.Scheme + "://" + u.Host + ":" + port;
        }
    }

    static class Poste
    {
        public static readonly string Nom = Environment.MachineName;
        public static readonly string Utilisateur = Environment.UserName;
        public static readonly string Domaine = Environment.UserDomainName;
        public static List<string> Groupes = new List<string>();
        public static string Ip = "";

        public static void Detecter()
        {
            try
            {
                var id = WindowsIdentity.GetCurrent();
                if (id.Groups != null)
                    foreach (var g in id.Groups)
                    {
                        try
                        {
                            var n = g.Translate(typeof(NTAccount)).Value;
                            if (n.Contains("\\")) n = n.Substring(n.LastIndexOf('\\') + 1);
                            if (Groupes.Count < 300) Groupes.Add(n);
                        }
                        catch { }
                    }
            }
            catch { }
            try
            {
                foreach (var a in Dns.GetHostAddresses(Nom))
                    if (a.AddressFamily == System.Net.Sockets.AddressFamily.InterNetwork && !IPAddress.IsLoopback(a)) { Ip = a.ToString(); break; }
            }
            catch { }
        }
    }

    // ================================================================ Échanges avec le serveur
    class ApiException : Exception { public int Code; public ApiException(string m, int c) : base(m) { Code = c; } }

    static class Api
    {
        public static string Jeton = null;
        public static string NomSup = "";
        public static event Action SessionSupFermee;
        static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 16 * 1024 * 1024 };

        public static Dictionary<string, object> Appel(string chemin, Dictionary<string, object> donnees = null)
        {
            return AppelVers(Config.Serveur, Config.Cle, chemin, donnees);
        }

        public static Dictionary<string, object> AppelVers(string serveur, string cle, string chemin, Dictionary<string, object> donnees)
        {
            donnees = donnees ?? new Dictionary<string, object>();
            donnees["poste"] = Poste.Nom;
            donnees["utilisateur"] = Poste.Utilisateur;
            donnees["domaine"] = Poste.Domaine;
            donnees["ip"] = Poste.Ip;
            var octets = Encoding.UTF8.GetBytes(Json.Serialize(donnees));
            HttpWebResponse rep;
            try
            {
                var req = (HttpWebRequest)WebRequest.Create(serveur + chemin);
                req.Method = "POST";
                req.ContentType = "application/json; charset=utf-8";
                req.Timeout = 8000;
                req.ReadWriteTimeout = 8000;
                req.Proxy = null; // serveur du réseau local : jamais de proxy
                req.KeepAlive = false;
                req.UserAgent = "ParcDesk-Assistance/" + Config.Version;
                req.Headers.Add("X-ParcDesk", "1");
                req.Headers.Add("X-Agent-Key", cle);
                if (Jeton != null && chemin.StartsWith("/api/agent/sup/")) req.Headers.Add("Authorization", "Bearer " + Jeton);
                req.ContentLength = octets.Length;
                using (var s = req.GetRequestStream()) s.Write(octets, 0, octets.Length);
                rep = (HttpWebResponse)req.GetResponse();
            }
            catch (WebException ex)
            {
                rep = ex.Response as HttpWebResponse;
                if (rep == null)
                {
                    var detail = ex.Status == WebExceptionStatus.Timeout ? "le serveur ne répond pas (délai dépassé)"
                               : ex.Status == WebExceptionStatus.ConnectFailure ? "connexion refusée ou bloquée (serveur arrêté, pare-feu ou mauvaise adresse)"
                               : ex.Status == WebExceptionStatus.NameResolutionFailure ? "nom de serveur introuvable"
                               : ex.Message;
                    throw new ApiException("Serveur injoignable : " + serveur + "\r\n" + detail, 0);
                }
            }
            catch (UriFormatException) { throw new ApiException("Adresse du serveur invalide : " + serveur, 0); }

            string texte; int code;
            using (rep)
            using (var lecteur = new StreamReader(rep.GetResponseStream(), Encoding.UTF8))
            {
                texte = lecteur.ReadToEnd();
                code = (int)rep.StatusCode;
            }
            Dictionary<string, object> obj = null;
            try { if (!string.IsNullOrEmpty(texte)) obj = Json.Deserialize<Dictionary<string, object>>(texte); } catch { }
            if (code >= 400)
            {
                if (code == 401 && chemin.StartsWith("/api/agent/sup/"))
                {
                    Jeton = null;
                    var ev = SessionSupFermee; if (ev != null) ev();
                }
                throw new ApiException(obj != null && obj.ContainsKey("erreur") ? Convert.ToString(obj["erreur"]) : "Erreur " + code + " du serveur", code);
            }
            if (obj == null) throw new ApiException("Réponse inattendue : " + serveur + " n'est pas un serveur ParcDesk", code);
            return obj;
        }

        public static Dictionary<string, object> Interroger(string serveur, string cle)
        {
            return AppelVers(serveur, cle, "/api/agent/poll", D("groupes", Poste.Groupes, "version", Config.Version));
        }

        public static Dictionary<string, object> D(params object[] kv)
        {
            var d = new Dictionary<string, object>();
            for (int i = 0; i + 1 < kv.Length; i += 2) d[(string)kv[i]] = kv[i + 1];
            return d;
        }
        public static string S(Dictionary<string, object> d, string k) { object v; return d != null && d.TryGetValue(k, out v) && v != null ? Convert.ToString(v) : ""; }
        public static bool B(Dictionary<string, object> d, string k) { object v; return d != null && d.TryGetValue(k, out v) && v is bool && (bool)v; }
        public static long N(Dictionary<string, object> d, string k) { object v; long n; return d != null && d.TryGetValue(k, out v) && v != null && long.TryParse(Convert.ToString(v), out n) ? n : 0; }
        public static List<Dictionary<string, object>> L(Dictionary<string, object> d, string k)
        {
            var r = new List<Dictionary<string, object>>();
            object v;
            if (d != null && d.TryGetValue(k, out v) && v is IEnumerable && !(v is string))
                foreach (var x in (IEnumerable)v) { var dx = x as Dictionary<string, object>; if (dx != null) r.Add(dx); }
            return r;
        }
        public static List<string> LS(Dictionary<string, object> d, string k)
        {
            var r = new List<string>();
            object v;
            if (d != null && d.TryGetValue(k, out v) && v is IEnumerable && !(v is string))
                foreach (var x in (IEnumerable)v) if (x != null) r.Add(Convert.ToString(x));
            return r;
        }
    }

    // ================================================================ Inventaire matériel (WMI, sans droits administrateur)
    static class Inventaire
    {
        static List<ManagementBaseObject> Q(string ns, string wql)
        {
            var r = new List<ManagementBaseObject>();
            try
            {
                using (var s = new ManagementObjectSearcher(new ManagementScope(ns), new ObjectQuery(wql)))
                {
                    s.Options.Timeout = TimeSpan.FromSeconds(20);
                    foreach (var o in s.Get()) r.Add(o);
                }
            }
            catch (Exception ex) { Journal.Ecrire("Inventaire : requête « " + wql + " » impossible : " + ex.Message); }
            return r;
        }
        static string T(ManagementBaseObject o, string p)
        {
            try { var v = o[p]; return v == null ? "" : Convert.ToString(v).Trim(); } catch { return ""; }
        }
        static string Taille(double octets)
        {
            if (octets <= 0) return "";
            double go = octets / 1e9;
            if (go >= 900) return Math.Round(go / 1000, go >= 1900 ? 0 : 1) + " To";
            int[] std = { 32, 64, 120, 128, 240, 250, 256, 320, 480, 500, 512, 640, 750 };
            foreach (var x in std) if (Math.Abs(go - x) / x < 0.06) return x + " Go";
            return Math.Round(go) + " Go";
        }
        static string Edid(object v)
        {
            var a = v as ushort[];
            if (a == null) return "";
            var sb = new StringBuilder();
            foreach (var c in a) { if (c == 0) break; sb.Append((char)c); }
            return sb.ToString().Trim();
        }
        static readonly Dictionary<string, string> Pnp = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase) {
            { "DEL", "Dell" }, { "HWP", "HP" }, { "HPN", "HP" }, { "SAM", "Samsung" }, { "SEC", "Samsung" }, { "LEN", "Lenovo" }, { "AOC", "AOC" },
            { "PHL", "Philips" }, { "ACR", "Acer" }, { "AUS", "ASUS" }, { "GSM", "LG" }, { "BNQ", "BenQ" }, { "VSC", "ViewSonic" },
            { "IVM", "Iiyama" }, { "ENC", "Eizo" }, { "SNY", "Sony" }, { "FUS", "Fujitsu" }, { "MSI", "MSI" }, { "HKC", "HKC" }, { "XMI", "Xiaomi" } };

        public static Dictionary<string, object> Collecter()
        {
            var m = new Dictionary<string, object>();
            var cs = Q(@"root\cimv2", "SELECT Manufacturer, Model, PCSystemType FROM Win32_ComputerSystem").FirstOrDefault();
            var produit = Q(@"root\cimv2", "SELECT Vendor, Name, Version, IdentifyingNumber FROM Win32_ComputerSystemProduct").FirstOrDefault();
            var bios = Q(@"root\cimv2", "SELECT SerialNumber FROM Win32_BIOS").FirstOrDefault();
            var boitier = Q(@"root\cimv2", "SELECT ChassisTypes, SerialNumber FROM Win32_SystemEnclosure").FirstOrDefault();
            var os = Q(@"root\cimv2", "SELECT Caption, Version, BuildNumber, ProductType, OSArchitecture FROM Win32_OperatingSystem").FirstOrDefault();

            string fab = cs != null ? T(cs, "Manufacturer") : "", mod = cs != null ? T(cs, "Model") : "";
            // Lenovo : « Model » contient le type machine (20L6S…), le nom commercial est dans Version (ThinkPad T480)
            if (produit != null && fab.ToUpperInvariant().StartsWith("LENOVO") && T(produit, "Version").Length > 0) mod = T(produit, "Version") + (mod.Length > 0 ? " (" + mod + ")" : "");
            m["fabricant"] = fab;
            m["modele"] = mod;
            string serie = bios != null ? T(bios, "SerialNumber") : "";
            if (serie.Length < 4 && produit != null) serie = T(produit, "IdentifyingNumber");
            if (serie.Length < 4 && boitier != null) serie = T(boitier, "SerialNumber");
            m["serie"] = serie;
            var chassis = new List<int>();
            try { var c = boitier != null ? boitier["ChassisTypes"] as ushort[] : null; if (c != null) chassis.AddRange(c.Select(x => (int)x)); } catch { }
            if (cs != null && T(cs, "PCSystemType") == "2" && !chassis.Contains(10)) chassis.Add(10);
            m["chassis"] = chassis;
            var v = (fab + " " + mod).ToLowerInvariant();
            m["virtuel"] = v.Contains("virtual") || v.Contains("vmware") || v.Contains("qemu") || v.Contains("kvm") || v.Contains("xen") || v.Contains("standard pc") || v.Contains("bochs") || v.Contains("parallels");

            if (os != null)
            {
                string ver = "";
                try { ver = Convert.ToString(Microsoft.Win32.Registry.GetValue(@"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Windows NT\CurrentVersion", "DisplayVersion", "")); } catch { }
                m["systeme"] = (T(os, "Caption").Replace("Microsoft ", "") + " " + ver).Trim() + " (" + T(os, "Version") + ", " + T(os, "OSArchitecture") + ")";
                int pt; m["type_produit"] = int.TryParse(T(os, "ProductType"), out pt) ? pt : 1;
            }

            var cpu = Q(@"root\cimv2", "SELECT Name, NumberOfCores FROM Win32_Processor").FirstOrDefault();
            if (cpu != null) m["processeur"] = System.Text.RegularExpressions.Regex.Replace(T(cpu, "Name"), @"\s+", " ").Replace("(R)", "").Replace("(TM)", "").Replace(" CPU", "") + (T(cpu, "NumberOfCores").Length > 0 ? " · " + T(cpu, "NumberOfCores") + " cœurs" : "");

            double ram = 0;
            foreach (var b in Q(@"root\cimv2", "SELECT Capacity FROM Win32_PhysicalMemory")) { double c; if (double.TryParse(T(b, "Capacity"), out c)) ram += c; }
            if (ram > 0) m["ram"] = Math.Round(ram / (1024.0 * 1024 * 1024)) + " Go";

            // Disques internes : type SSD / HDD via le module Stockage de Windows, sinon Win32_DiskDrive
            var disques = new List<string>();
            foreach (var d in Q(@"root\Microsoft\Windows\Storage", "SELECT FriendlyName, MediaType, BusType, Size FROM MSFT_PhysicalDisk"))
            {
                if (T(d, "BusType") == "7") continue; // USB
                var type = T(d, "MediaType") == "4" ? "SSD" : T(d, "MediaType") == "3" ? "HDD" : "Disque";
                double t; double.TryParse(T(d, "Size"), out t);
                disques.Add(type + " " + Taille(t) + (T(d, "FriendlyName").Length > 0 ? " (" + T(d, "FriendlyName") + ")" : ""));
            }
            if (disques.Count == 0)
                foreach (var d in Q(@"root\cimv2", "SELECT Model, Size, InterfaceType FROM Win32_DiskDrive"))
                {
                    if (T(d, "InterfaceType") == "USB") continue;
                    double t; double.TryParse(T(d, "Size"), out t);
                    disques.Add(Taille(t) + " (" + T(d, "Model") + ")");
                }
            m["stockage"] = string.Join(" + ", disques.Take(4));

            // Carte réseau utilisée (celle qui porte l'adresse IP du poste, sinon la première avec une passerelle)
            var cartes = Q(@"root\cimv2", "SELECT MACAddress, IPAddress, DefaultIPGateway FROM Win32_NetworkAdapterConfiguration WHERE IPEnabled = TRUE");
            var carte = cartes.FirstOrDefault(c => { var ips = c["IPAddress"] as string[]; return ips != null && ips.Contains(Poste.Ip); })
                     ?? cartes.FirstOrDefault(c => c["DefaultIPGateway"] is string[]) ?? cartes.FirstOrDefault();
            if (carte != null) m["mac"] = T(carte, "MACAddress");

            // Écrans externes (EDID) : on écarte la dalle intégrée des portables
            var internes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var c in Q(@"root\wmi", "SELECT InstanceName, VideoOutputTechnology FROM WmiMonitorConnectionParams"))
            {
                long tech; if (long.TryParse(T(c, "VideoOutputTechnology"), out tech) && (tech == 0x80000000L || tech == -2147483648L || tech == 11 || tech == 13)) internes.Add(T(c, "InstanceName"));
            }
            var ecrans = new List<Dictionary<string, object>>();
            foreach (var e in Q(@"root\wmi", "SELECT InstanceName, ManufacturerName, UserFriendlyName, SerialNumberID FROM WmiMonitorID"))
            {
                if (internes.Contains(T(e, "InstanceName"))) continue;
                string code = "", nom = "", sn = "";
                try { code = Edid(e["ManufacturerName"]); nom = Edid(e["UserFriendlyName"]); sn = Edid(e["SerialNumberID"]); } catch { }
                string marque; if (!Pnp.TryGetValue(code, out marque)) marque = code;
                ecrans.Add(new Dictionary<string, object> { { "fabricant", marque }, { "modele", nom }, { "serie", sn } });
            }
            m["ecrans"] = ecrans;
            return m;
        }

        public static Dictionary<string, object> Envoyer()
        {
            var m = Collecter();
            var r = Api.Appel("/api/agent/inventaire", Api.D("materiel", m));
            Journal.Ecrire("Inventaire envoyé : " + Api.S(m, "fabricant") + " " + Api.S(m, "modele") + " n° " + Api.S(m, "serie") + ", " + ((List<Dictionary<string, object>>)m["ecrans"]).Count + " écran(s), " + Api.N(r, "nouveaux") + " nouvel(s) équipement(s)");
            return r;
        }
    }

    // ================================================================ Charte graphique
    static class Theme
    {
        public static readonly Color Bleu = Color.FromArgb(24, 49, 83);
        public static readonly Color BleuClair = Color.FromArgb(232, 239, 248);
        public static readonly Color Accent = Color.FromArgb(245, 165, 36);
        public static readonly Color Fond = Color.FromArgb(244, 246, 249);
        public static readonly Color Texte = Color.FromArgb(30, 37, 48);
        public static readonly Color Gris = Color.FromArgb(104, 114, 128);
        public static readonly Color Bordure = Color.FromArgb(213, 218, 225);
        public static readonly Color Vert = Color.FromArgb(30, 123, 75);
        public static readonly Color Rouge = Color.FromArgb(180, 35, 24);
        public static readonly Color Ambre = Color.FromArgb(181, 110, 0);
        public static readonly Font Police = new Font("Segoe UI", 10f);
        public static readonly Font PolicePetite = new Font("Segoe UI", 9f);
        public static readonly Font PoliceGras = new Font("Segoe UI Semibold", 10f);
        public static readonly Font PoliceTitre = new Font("Segoe UI Semibold", 14f);
        public static readonly Font PoliceRubrique = new Font("Segoe UI Semibold", 8.5f);
        public static readonly Font Icones = new Font("Segoe MDL2 Assets", 18f);
        public static Icon IconeApp, IconeHorsLigne;
        public static Bitmap Logo;

        public static Bitmap DessinerLogo(int taille, bool horsLigne)
        {
            var bmp = new Bitmap(taille, taille);
            using (var g = Graphics.FromImage(bmp))
            {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                g.Clear(Color.Transparent);
                float t = taille;
                using (var chemin = Arrondi(new RectangleF(t * 0.03f, t * 0.03f, t * 0.94f, t * 0.94f), t * 0.22f))
                using (var b = new SolidBrush(horsLigne ? Color.FromArgb(120, 128, 140) : Color.FromArgb(36, 68, 112))) g.FillPath(b, chemin);
                using (var p = new Pen(horsLigne ? Color.FromArgb(220, 224, 230) : Accent, Math.Max(1.5f, t * 0.11f)) { StartCap = LineCap.Round, EndCap = LineCap.Round })
                {
                    g.DrawLine(p, t * 0.27f, t * 0.34f, t * 0.73f, t * 0.34f);
                    g.DrawLine(p, t * 0.27f, t * 0.50f, t * 0.73f, t * 0.50f);
                    g.DrawLine(p, t * 0.27f, t * 0.66f, t * 0.57f, t * 0.66f);
                }
            }
            return bmp;
        }
        public static GraphicsPath Arrondi(RectangleF r, float rayon)
        {
            var p = new GraphicsPath(); float d = rayon * 2;
            p.AddArc(r.X, r.Y, d, d, 180, 90); p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
            p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90); p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
            p.CloseFigure(); return p;
        }
        public static void Initialiser()
        {
            Logo = DessinerLogo(40, false);
            try { IconeApp = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
            if (IconeApp == null) IconeApp = Icon.FromHandle(DessinerLogo(32, false).GetHicon());
            IconeHorsLigne = Icon.FromHandle(DessinerLogo(32, true).GetHicon());
        }
    }

    enum StyleBouton { Principal, Secondaire, Danger, Lien }

    class Bouton : Button
    {
        public Bouton(string texte, StyleBouton style = StyleBouton.Secondaire, int largeur = 0)
        {
            Text = texte;
            Font = style == StyleBouton.Principal ? Theme.PoliceGras : Theme.Police;
            FlatStyle = FlatStyle.Flat;
            Cursor = Cursors.Hand;
            Height = 36;
            Width = largeur > 0 ? largeur : Math.Max(110, TextRenderer.MeasureText(texte, Font).Width + 36);
            Margin = new Padding(8, 0, 0, 0);
            UseVisualStyleBackColor = false;
            FlatAppearance.BorderSize = 1;
            switch (style)
            {
                case StyleBouton.Principal:
                    BackColor = Theme.Bleu; ForeColor = Color.White; FlatAppearance.BorderColor = Theme.Bleu;
                    FlatAppearance.MouseOverBackColor = Color.FromArgb(36, 68, 112); break;
                case StyleBouton.Danger:
                    BackColor = Color.White; ForeColor = Theme.Rouge; FlatAppearance.BorderColor = Color.FromArgb(230, 190, 186);
                    FlatAppearance.MouseOverBackColor = Color.FromArgb(253, 240, 239); break;
                case StyleBouton.Lien:
                    BackColor = Theme.Fond; ForeColor = Theme.Bleu; FlatAppearance.BorderSize = 0;
                    FlatAppearance.MouseOverBackColor = Theme.BleuClair; break;
                default:
                    BackColor = Color.White; ForeColor = Theme.Texte; FlatAppearance.BorderColor = Theme.Bordure;
                    FlatAppearance.MouseOverBackColor = Theme.Fond; break;
            }
        }
    }

    // Fenêtre type : bandeau bleu (logo, titre, sous-titre), zone de contenu, pied avec les boutons
    class Ecran : Form
    {
        public readonly Panel Corps;
        public readonly FlowLayoutPanel Pied;
        public readonly Label SousTitre;

        public Ecran(string titre, string sousTitre, int largeur, int hauteurCorps, bool redimensionnable = false)
        {
            Text = titre + " – ParcDesk";
            Font = Theme.Police;
            BackColor = Color.White;
            ForeColor = Theme.Texte;
            StartPosition = FormStartPosition.CenterScreen;
            Icon = Theme.IconeApp;
            ShowInTaskbar = true;
            MinimizeBox = redimensionnable;
            MaximizeBox = redimensionnable;
            FormBorderStyle = redimensionnable ? FormBorderStyle.Sizable : FormBorderStyle.FixedDialog;
            ClientSize = new Size(largeur, 72 + hauteurCorps + 65);
            if (redimensionnable) MinimumSize = new Size(Math.Min(largeur, 640), 360);

            var entete = new Panel { Dock = DockStyle.Top, Height = 72, BackColor = Theme.Bleu };
            var logo = new PictureBox { Image = Theme.Logo, SizeMode = PictureBoxSizeMode.CenterImage, Location = new Point(18, 16), Size = new Size(40, 40), BackColor = Color.Transparent };
            var lt = new Label { Text = titre, Font = Theme.PoliceTitre, ForeColor = Color.White, AutoSize = false, Location = new Point(70, 12), Size = new Size(largeur - 90, 28), BackColor = Color.Transparent, AutoEllipsis = true };
            SousTitre = new Label { Text = sousTitre ?? "", Font = Theme.PolicePetite, ForeColor = Color.FromArgb(196, 210, 228), AutoSize = false, Location = new Point(71, 42), Size = new Size(largeur - 90, 20), BackColor = Color.Transparent, AutoEllipsis = true };
            lt.Anchor = SousTitre.Anchor = AnchorStyles.Top | AnchorStyles.Left | AnchorStyles.Right;
            entete.Controls.AddRange(new Control[] { logo, lt, SousTitre });

            Pied = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 64, BackColor = Theme.Fond, FlowDirection = FlowDirection.RightToLeft, Padding = new Padding(12, 14, 12, 12), WrapContents = false };
            var trait = new Panel { Dock = DockStyle.Bottom, Height = 1, BackColor = Theme.Bordure };
            Corps = new Panel { Dock = DockStyle.Fill, BackColor = Color.White, Padding = new Padding(22, 18, 22, 12) };

            Controls.Add(Corps);
            Controls.Add(trait);
            Controls.Add(Pied);
            Controls.Add(entete);
        }

        // Les contrôles placés en coordonnées sont décalés de la marge intérieure du corps
        Point P(int x, int y) { return new Point(Corps.Padding.Left + x, Corps.Padding.Top + y); }

        // Pied : boutons de droite à gauche (le premier ajouté est le plus à droite)
        public Bouton AjouterBouton(string texte, StyleBouton style, EventHandler clic = null)
        {
            var b = new Bouton(texte, style);
            if (style == StyleBouton.Secondaire || style == StyleBouton.Danger) b.BackColor = Color.White;
            if (clic != null) b.Click += clic;
            Pied.Controls.Add(b);
            return b;
        }
        public Label Etiquette(string texte, int x, int y, int l = 0, bool discret = false)
        {
            var lb = new Label { Text = texte, Location = P(x, y), AutoSize = l == 0, Font = discret ? Theme.PolicePetite : Theme.PoliceGras, ForeColor = discret ? Theme.Gris : Theme.Texte, BackColor = Color.Transparent };
            if (l > 0) lb.Size = new Size(l, discret ? 36 : 20);
            Corps.Controls.Add(lb);
            return lb;
        }
        public TextBox Champ(int x, int y, int l, int h = 0, int max = 300)
        {
            var t = new TextBox { Location = P(x, y), Width = l, Font = Theme.Police, MaxLength = max, BorderStyle = BorderStyle.FixedSingle };
            if (h > 0) { t.Multiline = true; t.Height = h; t.ScrollBars = ScrollBars.Vertical; t.AcceptsReturn = true; }
            Corps.Controls.Add(t);
            return t;
        }
        public ComboBox Liste(int x, int y, int l, IEnumerable<string> valeurs)
        {
            var c = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, Location = P(x, y), Width = l, Font = Theme.Police, FlatStyle = FlatStyle.Flat };
            foreach (var v in valeurs) c.Items.Add(v);
            if (c.Items.Count > 0) c.SelectedIndex = 0;
            Corps.Controls.Add(c);
            return c;
        }
        public T Placer<T>(T c, int x, int y) where T : Control
        {
            c.Location = P(x, y);
            Corps.Controls.Add(c);
            return c;
        }
        public ListView Tableau(params object[] colonnes)
        {
            var lv = new ListView { View = View.Details, FullRowSelect = true, HideSelection = false, MultiSelect = false, Dock = DockStyle.Fill, Font = Theme.Police, BorderStyle = BorderStyle.FixedSingle, HeaderStyle = ColumnHeaderStyle.Nonclickable };
            for (int i = 0; i + 1 < colonnes.Length; i += 2) lv.Columns.Add((string)colonnes[i], (int)colonnes[i + 1]);
            Corps.Controls.Add(lv);
            return lv;
        }
    }

    // Tuile de l'écran d'accueil : icône, titre, description
    class Tuile : Panel
    {
        bool survol;
        static readonly bool iconesDispo = Theme.Icones.Name == "Segoe MDL2 Assets";
        static readonly Dictionary<string, string> repli = new Dictionary<string, string> {
            { "\uE7BA", "!" }, { "\uE8FD", "≡" }, { "\uE789", "✉" }, { "\uE8BD", "✓" }, { "\uE9D5", "☰" }, { "\uE710", "+" } };
        public Tuile(string glyphe, string texte, string description, int largeur)
        {
            if (!iconesDispo && repli.ContainsKey(glyphe)) glyphe = repli[glyphe];
            Size = new Size(largeur, 76);
            Margin = new Padding(0, 0, 12, 12);
            BackColor = Theme.Fond;
            Cursor = Cursors.Hand;
            DoubleBuffered = true;
            var icone = new Label { Text = glyphe, Font = iconesDispo ? Theme.Icones : new Font("Segoe UI Semibold", 18f), ForeColor = Theme.Bleu, Location = new Point(12, 18), Size = new Size(42, 40), TextAlign = ContentAlignment.MiddleCenter, BackColor = Color.Transparent };
            var titre = new Label { Text = texte, Font = Theme.PoliceGras, ForeColor = Theme.Texte, Location = new Point(62, 15), Size = new Size(largeur - 72, 22), BackColor = Color.Transparent, AutoEllipsis = true };
            var desc = new Label { Text = description, Font = Theme.PolicePetite, ForeColor = Theme.Gris, Location = new Point(62, 38), Size = new Size(largeur - 72, 32), BackColor = Color.Transparent };
            Controls.AddRange(new Control[] { icone, titre, desc });
            foreach (Control c in new Control[] { this, icone, titre, desc })
            {
                c.MouseEnter += (s, e) => { survol = true; Invalidate(); };
                c.MouseLeave += (s, e) => { survol = ClientRectangle.Contains(PointToClient(Cursor.Position)); Invalidate(); };
                if (c != this) c.Click += (s, e) => OnClick(e);
            }
        }
        protected override void OnPaint(PaintEventArgs e)
        {
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            var r = new RectangleF(0.5f, 0.5f, Width - 1.5f, Height - 1.5f);
            using (var p = Theme.Arrondi(r, 8))
            {
                using (var b = new SolidBrush(survol ? Theme.BleuClair : Color.White)) e.Graphics.FillPath(b, p);
                using (var pen = new Pen(survol ? Color.FromArgb(160, 182, 212) : Theme.Bordure)) e.Graphics.DrawPath(pen, p);
            }
        }
    }

    static class UI
    {
        public static void Info(string texte, MessageBoxIcon icone = MessageBoxIcon.Information)
        {
            MessageBox.Show(texte, "ParcDesk Assistance", MessageBoxButtons.OK, icone);
        }
        public static bool Question(string texte)
        {
            return MessageBox.Show(texte, "ParcDesk Assistance", MessageBoxButtons.YesNo, MessageBoxIcon.Question) == DialogResult.Yes;
        }
        // Appel réseau hors du fil de l'interface, puis retour sur le fil de l'interface
        public static void Async(Control ctl, Func<Dictionary<string, object>> appel, Action<Dictionary<string, object>> ok, Action<Exception> erreur = null)
        {
            var ui = TaskScheduler.FromCurrentSynchronizationContext();
            Task.Factory.StartNew(appel).ContinueWith(t =>
            {
                if (ctl != null && ctl.IsDisposed) return;
                if (t.Exception != null)
                {
                    var ex = t.Exception.InnerException ?? t.Exception;
                    if (!(ex is ApiException)) Journal.Ecrire("Erreur : " + ex);
                    if (erreur != null) erreur(ex); else Info(ex.Message, MessageBoxIcon.Error);
                }
                else
                {
                    try { ok(t.Result); }
                    catch (Exception ex) { Journal.Ecrire("Erreur d'affichage : " + ex); Info("Erreur inattendue : " + ex.Message, MessageBoxIcon.Error); }
                }
            }, ui);
        }
        // Une seule fenêtre de chaque type ouverte à la fois
        static readonly Dictionary<string, Form> ouvertes = new Dictionary<string, Form>();
        public static void Unique(string cle, Func<Form> creer)
        {
            Form f;
            if (ouvertes.TryGetValue(cle, out f) && !f.IsDisposed)
            {
                if (f.WindowState == FormWindowState.Minimized) f.WindowState = FormWindowState.Normal;
                f.Activate(); return;
            }
            f = creer();
            if (f == null) return;
            ouvertes[cle] = f;
            f.FormClosed += (s, e) => ouvertes.Remove(cle);
            f.Show(); f.Activate();
        }
    }

    // ================================================================ Installation sur le poste
    static class Installation
    {
        public const string NomExe = "ParcDesk-Assistance.exe";
        public static string Dossier { get { return Journal.Dossier; } }
        public static string ExeInstalle { get { return Path.Combine(Dossier, NomExe); } }
        static string RaccourciDemarrage { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Startup), "ParcDesk Assistance.lnk"); } }
        static string RaccourciBureau { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Signaler un problème informatique.lnk"); } }
        static string RaccourciMenu { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "ParcDesk Assistance.lnk"); } }

        public static bool EstInstalle { get { return File.Exists(ExeInstalle); } }
        public static bool CopieInstallee { get { return MemeChemin(Application.ExecutablePath, ExeInstalle); } }
        public static bool SurReseau
        {
            get
            {
                var p = Application.ExecutablePath;
                if (p.StartsWith(@"\\")) return true;
                try { return new DriveInfo(Path.GetPathRoot(p)).DriveType == DriveType.Network; } catch { return false; }
            }
        }
        static bool MemeChemin(string a, string b)
        {
            try { return string.Equals(Path.GetFullPath(a).TrimEnd('\\'), Path.GetFullPath(b).TrimEnd('\\'), StringComparison.OrdinalIgnoreCase); } catch { return false; }
        }

        static void ArreterAutresInstances()
        {
            int session = Process.GetCurrentProcess().SessionId, moi = Process.GetCurrentProcess().Id;
            foreach (var p in Process.GetProcessesByName(Path.GetFileNameWithoutExtension(NomExe)))
            {
                try { if (p.Id != moi && p.SessionId == session) { p.Kill(); p.WaitForExit(3000); } } catch { }
            }
        }

        static void Raccourci(string chemin, string cible, string arguments, string description)
        {
            var type = Type.GetTypeFromProgID("WScript.Shell");
            object shell = Activator.CreateInstance(type);
            try
            {
                object lnk = type.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { chemin });
                var t = lnk.GetType();
                t.InvokeMember("TargetPath", BindingFlags.SetProperty, null, lnk, new object[] { cible });
                t.InvokeMember("Arguments", BindingFlags.SetProperty, null, lnk, new object[] { arguments });
                t.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, lnk, new object[] { Path.GetDirectoryName(cible) });
                t.InvokeMember("Description", BindingFlags.SetProperty, null, lnk, new object[] { description });
                t.InvokeMember("IconLocation", BindingFlags.SetProperty, null, lnk, new object[] { cible + ",0" });
                t.InvokeMember("Save", BindingFlags.InvokeMethod, null, lnk, null);
            }
            finally { System.Runtime.InteropServices.Marshal.FinalReleaseComObject(shell); }
        }

        public static void Installer(string serveur, string cle, bool raccourciBureau)
        {
            Directory.CreateDirectory(Dossier);
            if (!CopieInstallee)
            {
                ArreterAutresInstances();
                File.Copy(Application.ExecutablePath, ExeInstalle, true);
            }
            Config.Enregistrer(serveur, cle, Path.Combine(Dossier, Config.NomFichier));
            Raccourci(RaccourciDemarrage, ExeInstalle, "", "ParcDesk Assistance (démarrage automatique)");
            Raccourci(RaccourciMenu, ExeInstalle, "", "ParcDesk Assistance");
            if (raccourciBureau) Raccourci(RaccourciBureau, ExeInstalle, "--signaler", "Signaler un problème au service informatique");
            else if (File.Exists(RaccourciBureau)) File.Delete(RaccourciBureau);
            Journal.Ecrire("Installation dans " + Dossier + " (serveur " + serveur + ")");
        }

        public static void Desinstaller()
        {
            foreach (var r in new[] { RaccourciDemarrage, RaccourciBureau, RaccourciMenu })
                try { if (File.Exists(r)) File.Delete(r); } catch { }
            ArreterAutresInstances();
            // l'exe en cours ne peut pas se supprimer lui-même : suppression différée du dossier
            var cmd = "/c timeout /t 3 /nobreak >nul & rmdir /s /q \"" + Dossier + "\"";
            Process.Start(new ProcessStartInfo("cmd.exe", cmd) { CreateNoWindow = true, UseShellExecute = false, WindowStyle = ProcessWindowStyle.Hidden });
        }
    }

    // ================================================================ Assistant : installation / connexion au serveur
    class FenetreConfiguration : Ecran
    {
        readonly TextBox serveur, cle;
        readonly Label etat;
        readonly CheckBox bureau;
        readonly bool installation;
        bool enCours;
        public bool Termine;
        public bool LancerSansInstaller;

        public FenetreConfiguration(bool installation)
            : base(installation ? (Installation.EstInstalle ? "Mettre à jour ParcDesk Assistance" : "Installer ParcDesk Assistance") : "Connexion au serveur",
                   installation ? "Assistance informatique et messages du service informatique" : "Adresse du serveur ParcDesk et clé de l'application",
                   580, installation ? 346 : 300)
        {
            this.installation = installation;
            const int L = 536;
            Etiquette(installation
                ? "L'application s'installe pour votre session Windows (sans droits administrateur) et démarre à chaque ouverture de session. Elle se place près de l'horloge."
                : "Ces informations sont fournies par le service informatique (plateforme ParcDesk → Paramètres → Application des postes).", 0, 0, L, true);
            Etiquette("Adresse du serveur", 0, 48);
            serveur = Champ(0, 72, L, 0, 200);
            Etiquette("Exemple : 192.168.10.9  ou  http://192.168.10.9:3100   (port 3100 par défaut)", 0, 102, L, true).Height = 20;
            Etiquette("Clé de l'application", 0, 134);
            cle = Champ(0, 158, L, 0, 100);
            cle.Font = new Font("Consolas", 10.5f);
            var importer = Placer(new Bouton("Importer un fichier de configuration…", StyleBouton.Lien) { BackColor = Color.White }, -8, 198);
            var tester = Placer(new Bouton("Tester la connexion", StyleBouton.Secondaire, 170), L - 170, 198);
            etat = Placer(new Label { Size = new Size(L, 40), Font = Theme.PolicePetite, ForeColor = Theme.Gris }, 0, 244);
            if (installation)
                bureau = Placer(new CheckBox { Text = "Créer le raccourci « Signaler un problème informatique » sur le bureau", Checked = true, AutoSize = true, Font = Theme.Police }, 0, 290);

            string s, k;
            if (Config.Valide) { serveur.Text = Config.Serveur; cle.Text = Config.Cle; }
            else if (Config.Lire(Path.Combine(Config.DossierExe, Config.NomFichier), out s, out k)) { serveur.Text = s; cle.Text = k; }
            if (serveur.Text.Length > 0 && cle.Text.Length > 0) Etat("Configuration reprise du fichier " + Config.NomFichier + ". Cliquez sur « Tester la connexion » pour vérifier.", Theme.Gris);

            importer.Click += (o, e) => Importer();
            tester.Click += (o, e) => Tester(null);
            var ok = AjouterBouton(installation ? (Installation.EstInstalle ? "Mettre à jour" : "Installer") : "Enregistrer", StyleBouton.Principal, (o, e) => Valider());
            var annuler = AjouterBouton("Annuler", StyleBouton.Secondaire, (o, e) => Close());
            if (installation && !Installation.EstInstalle)
                AjouterBouton("Utiliser sans installer", StyleBouton.Lien, (o, e) =>
                {
                    var adr = Saisie(); if (adr == null) return;
                    var cl = cle.Text.Trim();
                    Tester(() => { Config.Serveur = adr; Config.Cle = cl; LancerSansInstaller = true; Termine = true; Close(); });
                });
            AcceptButton = ok; CancelButton = annuler;
            Shown += (o, e) => { Activate(); (serveur.Text.Length == 0 ? serveur : (Control)ok).Focus(); };
        }

        void Etat(string texte, Color couleur) { etat.Text = texte; etat.ForeColor = couleur; }

        string Saisie()
        {
            var s = Config.NormaliserServeur(serveur.Text);
            if (s == null) { Etat("Adresse du serveur invalide. Exemple : 192.168.10.9 ou http://192.168.10.9:3100", Theme.Rouge); serveur.Focus(); return null; }
            if (cle.Text.Trim().Length < 8) { Etat("Saisissez la clé de l'application ou importez le fichier de configuration.", Theme.Rouge); cle.Focus(); return null; }
            serveur.Text = s;
            return s;
        }

        void Importer()
        {
            using (var d = new OpenFileDialog { Title = "Fichier de configuration ParcDesk", Filter = "Configuration ParcDesk (*.config)|*.config|Tous les fichiers (*.*)|*.*" })
            {
                if (d.ShowDialog(this) != DialogResult.OK) return;
                string s, k;
                if (!Config.Lire(d.FileName, out s, out k)) { Etat("Ce fichier ne contient pas de configuration ParcDesk valide (lignes serveur= et cle=).", Theme.Rouge); return; }
                serveur.Text = s; cle.Text = k;
                Tester(null);
            }
        }

        // siOk : action après un test réussi ; siEchec : action après un échec
        void Tester(Action siOk, Action siEchec = null)
        {
            if (enCours) return;
            var s = Saisie(); if (s == null) return;
            var k = cle.Text.Trim();
            enCours = true;
            Etat("Connexion à " + s + "…", Theme.Gris);
            UseWaitCursor = true;
            UI.Async(this, () => Api.Interroger(s, k), r =>
            {
                enCours = false; UseWaitCursor = false;
                Etat("✔ Connexion réussie" + (Api.S(r, "organisation").Length > 0 ? " – " + Api.S(r, "organisation") : ""), Theme.Vert);
                if (siOk != null) siOk();
            }, ex =>
            {
                enCours = false; UseWaitCursor = false;
                Etat("✖ " + ex.Message, Theme.Rouge);
                if (siEchec != null) siEchec();
            });
        }

        void Valider()
        {
            var s = Saisie(); if (s == null) return;
            var k = cle.Text.Trim();
            Tester(() => Enregistrer(s, k), () =>
            {
                if (UI.Question("Le serveur ne répond pas pour l'instant.\r\n\r\nEnregistrer quand même cette configuration ? L'application réessaiera automatiquement.")) Enregistrer(s, k);
            });
        }

        void Enregistrer(string s, string k)
        {
            if (Termine) return;
            try
            {
                if (installation) Installation.Installer(s, k, bureau.Checked);
                else
                {
                    var chemin = Config.Fichier;
                    if (string.IsNullOrEmpty(chemin) || !EstModifiable(chemin)) chemin = Config.FichierUtilisateur;
                    Config.Enregistrer(s, k, chemin);
                }
                Termine = true;
                Close();
            }
            catch (Exception ex)
            {
                Journal.Ecrire("Enregistrement impossible : " + ex);
                Etat("✖ Enregistrement impossible : " + ex.Message, Theme.Rouge);
            }
        }
        static bool EstModifiable(string chemin)
        {
            try { using (new FileStream(chemin, FileMode.Open, FileAccess.ReadWrite)) { } return true; } catch { return false; }
        }
    }

    // ================================================================ Message diffusé
    class FenetreMessage : Form
    {
        bool lu;
        public FenetreMessage(Dictionary<string, object> m)
        {
            var niveau = Api.S(m, "niveau");
            var couleur = niveau == "Urgent" ? Theme.Rouge : niveau == "Important" ? Theme.Ambre : Theme.Bleu;
            Text = "Message du service informatique";
            StartPosition = FormStartPosition.CenterScreen;
            TopMost = true;
            ClientSize = new Size(620, 420);
            FormBorderStyle = FormBorderStyle.FixedDialog;
            ControlBox = false;
            ShowInTaskbar = true;
            BackColor = Color.White;
            Font = Theme.Police;
            Icon = Theme.IconeApp;

            var bandeau = new Panel { Dock = DockStyle.Top, Height = 88, BackColor = couleur };
            var badge = new Label
            {
                Text = (niveau.Length > 0 ? niveau : "Info").ToUpperInvariant(), Font = Theme.PoliceRubrique, ForeColor = couleur, BackColor = Color.White,
                AutoSize = true, Padding = new Padding(6, 2, 6, 2), Location = new Point(22, 14),
            };
            var titre = new Label
            {
                Text = Api.S(m, "titre"), Font = new Font("Segoe UI Semibold", 15f), ForeColor = Color.White, BackColor = Color.Transparent,
                Location = new Point(20, 42), Size = new Size(580, 34), AutoEllipsis = true,
            };
            bandeau.Controls.AddRange(new Control[] { badge, titre });
            var corps = new TextBox
            {
                Multiline = true, ReadOnly = true, BorderStyle = BorderStyle.None, BackColor = Color.White, ScrollBars = ScrollBars.Vertical,
                Font = new Font("Segoe UI", 12f), Location = new Point(24, 108), Size = new Size(572, 220), TabStop = false,
                Text = Api.S(m, "message").Replace("\r\n", "\n").Replace("\n", "\r\n"),
            };
            var pied = new Panel { Dock = DockStyle.Bottom, Height = 76, BackColor = Theme.Fond };
            var info = new Label
            {
                Text = "Envoyé par " + Api.S(m, "auteur") + "\r\nle " + Api.S(m, "date"), ForeColor = Theme.Gris,
                Font = Theme.PolicePetite, Location = new Point(22, 18), Size = new Size(360, 40),
            };
            var ok = new Bouton("J'ai lu", StyleBouton.Principal, 170) { Location = new Point(428, 18), Height = 40, BackColor = couleur, Font = new Font("Segoe UI Semibold", 11f) };
            ok.FlatAppearance.BorderColor = couleur;
            ok.FlatAppearance.MouseOverBackColor = ControlPaint.Dark(couleur, 0.05f);
            ok.Click += (s, e) => { lu = true; Close(); };
            pied.Controls.AddRange(new Control[] { info, ok });
            Controls.AddRange(new Control[] { corps, pied, bandeau });
            AcceptButton = ok;
            Shown += (s, e) =>
            {
                Activate(); BringToFront(); ok.Focus();
                try { if (niveau == "Urgent") SystemSounds.Hand.Play(); else SystemSounds.Asterisk.Play(); } catch { }
            };
            FormClosing += (s, e) => { if (!lu && e.CloseReason == CloseReason.UserClosing) e.Cancel = true; };
        }
    }

    // ================================================================ Formulaire de demande (agent) / nouveau ticket (superviseur)
    static class Formulaires
    {
        public static Form Signaler(bool superviseur, List<string> categories)
        {
            int dy = superviseur ? 124 : 0;
            const int L = 516;
            var f = new Ecran(superviseur ? "Nouveau ticket pour un agent" : "Signaler un problème",
                superviseur ? "Créé par " + Api.NomSup + " depuis le poste " + Poste.Nom : "Poste " + Poste.Nom + " · session " + Poste.Domaine + "\\" + Poste.Utilisateur, 560, 404 + dy);
            f.TopMost = true;
            TextBox pour = null, posteC = null; ComboBox prio = null;
            if (superviseur)
            {
                f.Etiquette("Agent concerné (nom ou identifiant Windows)", 0, 0);
                pour = f.Champ(0, 24, L, 0, 100);
                f.Etiquette("Poste concerné", 0, 62);
                posteC = f.Champ(0, 86, 248, 0, 64);
                f.Etiquette("Priorité", 268, 62);
                prio = f.Liste(268, 86, 248, new[] { "Normale", "Basse", "Haute", "Critique" });
            }
            f.Etiquette("Objet de la demande *", 0, dy);
            var objet = f.Champ(0, dy + 24, L, 0, 200);
            f.Etiquette("Type de problème", 0, dy + 62);
            var type = f.Liste(0, dy + 86, L, new[] { "" }.Concat(categories ?? new List<string>()));
            f.Etiquette("Description", 0, dy + 124);
            f.Etiquette("Que se passe-t-il ? Depuis quand ? Quel message s'affiche ?", 100, dy + 126, L - 100, true).TextAlign = ContentAlignment.TopRight;
            var desc = f.Champ(0, dy + 148, L, 150, 4000);
            f.Etiquette("Téléphone ou poste à rappeler", 0, dy + 312);
            var tel = f.Champ(0, dy + 336, 248, 0, 40);

            Bouton envoyer = null;
            envoyer = f.AjouterBouton("Envoyer la demande", StyleBouton.Principal, (s, e) =>
            {
                if (objet.Text.Trim().Length == 0) { UI.Info("Indiquez l'objet de la demande.", MessageBoxIcon.Warning); objet.Focus(); return; }
                envoyer.Enabled = false;
                var d = Api.D("titre", objet.Text.Trim(), "categorie", Convert.ToString(type.SelectedItem), "description", desc.Text, "telephone", tel.Text.Trim());
                string chemin = "/api/agent/ticket";
                if (superviseur)
                {
                    chemin = "/api/agent/sup/nouveau-ticket";
                    d["pour"] = pour.Text.Trim(); d["poste_concerne"] = posteC.Text.Trim(); d["priorite"] = Convert.ToString(prio.SelectedItem);
                }
                UI.Async(f, () => Api.Appel(chemin, d), r =>
                {
                    UI.Info("Votre demande a bien été transmise au service informatique.\r\n\r\nNuméro de suivi : " + Api.S(r, "numero"));
                    f.Close();
                }, ex =>
                {
                    UI.Info("La demande n'a pas pu être envoyée :\r\n" + ex.Message + "\r\n\r\nAppelez le service informatique.", MessageBoxIcon.Error);
                    envoyer.Enabled = true;
                });
            });
            f.CancelButton = f.AjouterBouton("Annuler", StyleBouton.Secondaire, (s, e) => f.Close());
            f.Shown += (s, e) => { f.Activate(); if (superviseur) pour.Focus(); else objet.Focus(); };
            return f;
        }
    }

    // ================================================================ Application (zone de notification)
    class AppContext : ApplicationContext
    {
        readonly NotifyIcon icone;
        readonly System.Windows.Forms.Timer minuterie;
        readonly Control ui = new Control();
        readonly List<long> lusEnAttente = new List<long>();
        readonly HashSet<long> dejaAffiches = new HashSet<long>();
        List<string> categories = new List<string>();
        bool occupe, connecte, espaceSup, premierContact = true, inventaireEnCours;
        DateTime dernierInventaire = DateTime.MinValue;
        string organisation = "", derniereErreur = "";
        ToolStripItem sepSup, miConnexion, miDiffuser, miMesDiff, miTickets, miNouveauTicket, miDeco;

        public AppContext()
        {
            ui.CreateControl();
            var menu = new ContextMenuStrip { Font = Theme.Police, ShowImageMargin = false };
            var ouvrir = menu.Items.Add("Ouvrir ParcDesk Assistance", null, (s, e) => Accueil());
            ouvrir.Font = Theme.PoliceGras;
            menu.Items.Add("Signaler un problème…", null, (s, e) => Signaler(false));
            menu.Items.Add("Mes demandes", null, (s, e) => MesDemandes());
            sepSup = new ToolStripSeparator(); menu.Items.Add(sepSup);
            miConnexion = menu.Items.Add("Espace superviseur…", null, (s, e) => Connexion(null));
            miDiffuser = menu.Items.Add("Diffuser un message…", null, (s, e) => Sup(Diffuser));
            miMesDiff = menu.Items.Add("Mes messages diffusés", null, (s, e) => Sup(MesDiffusions));
            miTickets = menu.Items.Add("Tickets du site", null, (s, e) => Sup(TicketsSite));
            miNouveauTicket = menu.Items.Add("Créer un ticket pour un agent…", null, (s, e) => Sup(() => Signaler(true)));
            miDeco = menu.Items.Add("Quitter l'espace superviseur", null, (s, e) => DeconnexionSup());
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("À propos et connexion…", null, (s, e) => APropos());

            icone = new NotifyIcon { Icon = Theme.IconeApp, Text = "ParcDesk Assistance", ContextMenuStrip = menu, Visible = true };
            icone.MouseClick += (s, e) => { if (e.Button == MouseButtons.Left) Accueil(); };
            Api.SessionSupFermee += () => ui.BeginInvoke((Action)MajMenu);
            MajMenu();

            minuterie = new System.Windows.Forms.Timer { Interval = 1500 };
            minuterie.Tick += (s, e) => Interroger();
            minuterie.Start();
        }

        public bool EspaceSupVisible { get { return espaceSup || Api.Jeton != null; } }
        public bool Connecte { get { return connecte; } }
        public string Organisation { get { return organisation; } }

        public void MajMenu()
        {
            bool sup = Api.Jeton != null;
            sepSup.Visible = espaceSup || sup;
            miConnexion.Visible = espaceSup && !sup;
            miDiffuser.Visible = miMesDiff.Visible = miTickets.Visible = miNouveauTicket.Visible = miDeco.Visible = sup;
            if (sup) miDeco.Text = "Quitter l'espace superviseur (" + Api.NomSup + ")";
            var acc = FenetreAccueil.Ouverte; if (acc != null) acc.Rafraichir();
        }

        void Etat(bool ok, string erreur)
        {
            if (!ok && erreur != derniereErreur) Journal.Ecrire("Serveur non joignable : " + erreur.Replace("\r\n", " – "));
            if (ok && !connecte && !premierContact) Journal.Ecrire("Connexion au serveur rétablie");
            connecte = ok; derniereErreur = erreur;
            icone.Icon = ok ? Theme.IconeApp : Theme.IconeHorsLigne;
            var t = ok ? "ParcDesk Assistance" + (organisation.Length > 0 ? " – " + organisation : "") : "ParcDesk Assistance – serveur non joignable";
            icone.Text = t.Length > 63 ? t.Substring(0, 63) : t;
            var acc = FenetreAccueil.Ouverte; if (acc != null) acc.Rafraichir();
        }

        // Interrogation régulière du serveur (hors du fil de l'interface)
        void Interroger()
        {
            if (occupe) return;
            occupe = true;
            minuterie.Stop();
            List<long> aRenvoyer; lock (lusEnAttente) aRenvoyer = lusEnAttente.ToList();
            UI.Async(ui, () =>
            {
                foreach (var id in aRenvoyer)
                {
                    try { Api.Appel("/api/agent/lu", Api.D("diffusion_id", id)); lock (lusEnAttente) lusEnAttente.Remove(id); } catch { }
                }
                return Api.Interroger(Config.Serveur, Config.Cle);
            }, r =>
            {
                long intervalle = Api.N(r, "intervalle");
                minuterie.Interval = (int)Math.Max(5, Math.Min(300, intervalle > 0 ? intervalle : 15)) * 1000;
                var cats = Api.LS(r, "categories"); if (cats.Count > 0) categories = cats;
                organisation = Api.S(r, "organisation");
                bool vis = Api.B(r, "espace_superviseur");
                if (vis != espaceSup) { espaceSup = vis; MajMenu(); }
                Etat(true, "");
                premierContact = false;
                if (Api.B(r, "inventaire") && !inventaireEnCours && (DateTime.Now - dernierInventaire).TotalMinutes > 60)
                {
                    inventaireEnCours = true; dernierInventaire = DateTime.Now;
                    Task.Factory.StartNew(() => { try { Inventaire.Envoyer(); } catch (Exception ex) { Journal.Ecrire("Inventaire non envoyé : " + ex.Message); } finally { inventaireEnCours = false; } });
                }
                foreach (var m in Api.L(r, "messages"))
                {
                    long id = Api.N(m, "id");
                    if (dejaAffiches.Contains(id)) continue;
                    dejaAffiches.Add(id);
                    using (var f = new FenetreMessage(m)) f.ShowDialog();
                    try { Api.Appel("/api/agent/lu", Api.D("diffusion_id", id)); }
                    catch { lock (lusEnAttente) lusEnAttente.Add(id); }
                }
                occupe = false; minuterie.Start();
            }, ex =>
            {
                if (premierContact)
                    icone.ShowBalloonTip(8000, "ParcDesk Assistance", "Le serveur du service informatique ne répond pas. Nouvel essai automatique toutes les 30 secondes.", ToolTipIcon.Warning);
                premierContact = false;
                Etat(false, ex.Message);
                minuterie.Interval = 30000;
                occupe = false; minuterie.Start();
            });
        }

        // ---- fenêtres
        public void Accueil() { UI.Unique("accueil", () => new FenetreAccueil(this)); }

        public void Signaler(bool superviseur)
        {
            UI.Unique(superviseur ? "ticket-sup" : "signaler", () => Formulaires.Signaler(superviseur, categories));
        }

        public void MesDemandes()
        {
            UI.Unique("demandes", () =>
            {
                var f = new Ecran("Mes demandes", "Vos demandes au service informatique et leur avancement", 820, 340, true);
                var lv = f.Tableau("N°", 115, "Objet", 300, "Statut", 100, "Ouverte le", 135, "Prise en charge par", 150);
                lv.ShowItemToolTips = true;
                f.AjouterBouton("Fermer", StyleBouton.Secondaire, (s, e) => f.Close());
                f.AjouterBouton("Nouvelle demande…", StyleBouton.Principal, (s, e) => Signaler(false));
                f.Shown += (s, e) => UI.Async(f, () => Api.Appel("/api/agent/mes-tickets"), r =>
                {
                    foreach (var t in Api.L(r, "tickets"))
                    {
                        var it = new ListViewItem(new[] { Api.S(t, "numero"), Api.S(t, "titre"), Api.S(t, "statut"), Api.S(t, "created_at"), Api.S(t, "technicien") });
                        if (Api.S(t, "solution").Length > 0) it.ToolTipText = "Solution : " + Api.S(t, "solution");
                        var st = Api.S(t, "statut");
                        if (st == "Résolu" || st == "Clos") it.ForeColor = Theme.Vert;
                        lv.Items.Add(it);
                    }
                    if (lv.Items.Count == 0) lv.Items.Add(new ListViewItem(new[] { "", "Aucune demande enregistrée.", "", "", "" }) { ForeColor = Theme.Gris });
                });
                return f;
            });
        }

        // ---- espace superviseur
        public void Sup(Action action)
        {
            if (Api.Jeton != null) action(); else Connexion(action);
        }

        public void Connexion(Action ensuite)
        {
            UI.Unique("connexion", () =>
            {
                var f = new Ecran("Espace superviseur", "Connexion avec votre compte de la plateforme ParcDesk", 440, 150);
                f.TopMost = true;
                f.Etiquette("Identifiant", 0, 0);
                var id = f.Champ(0, 24, 396, 0, 50);
                f.Etiquette("Mot de passe", 0, 66);
                var mdp = f.Champ(0, 90, 396, 0, 100);
                mdp.UseSystemPasswordChar = true;
                Bouton ok = null;
                ok = f.AjouterBouton("Se connecter", StyleBouton.Principal, (s, e) =>
                {
                    if (id.Text.Trim().Length == 0 || mdp.Text.Length == 0) { UI.Info("Saisissez votre identifiant et votre mot de passe.", MessageBoxIcon.Warning); return; }
                    ok.Enabled = false;
                    var d = Api.D("identifiant", id.Text.Trim(), "mot_de_passe", mdp.Text);
                    mdp.Text = "";
                    UI.Async(f, () => Api.Appel("/api/agent/connexion", d), r =>
                    {
                        Api.Jeton = Api.S(r, "jeton");
                        Api.NomSup = Api.S(r, "nom");
                        MajMenu();
                        icone.ShowBalloonTip(4000, "ParcDesk Assistance", "Espace superviseur : connecté en tant que " + Api.NomSup, ToolTipIcon.Info);
                        f.Close();
                        if (ensuite != null) ensuite();
                    }, ex => { UI.Info("Connexion impossible :\r\n" + ex.Message, MessageBoxIcon.Error); ok.Enabled = true; mdp.Focus(); });
                });
                f.CancelButton = f.AjouterBouton("Annuler", StyleBouton.Secondaire, (s, e) => f.Close());
                f.AcceptButton = ok;
                f.Shown += (s, e) => id.Focus();
                return f;
            });
        }

        public void DeconnexionSup()
        {
            UI.Async(ui, () => { try { return Api.Appel("/api/agent/sup/deconnexion"); } catch { return null; } }, r => { });
            Api.Jeton = null; Api.NomSup = "";
            MajMenu();
        }

        static readonly int[] DureesMin = { 60, 240, 600, 1440, 4320 };
        static readonly string[] DureesLib = { "1 heure", "4 heures", "Journée (10 heures)", "24 heures", "3 jours" };

        public void Diffuser()
        {
            UI.Async(ui, () => Api.Appel("/api/agent/sup/cibles"), c => UI.Unique("diffuser", () =>
            {
                const int L = 536;
                var f = new Ecran("Diffuser un message", "Le message s'affiche au premier plan sur les postes concernés", 580, 420);
                f.TopMost = true;
                f.Etiquette("Titre *", 0, 0);
                var titre = f.Champ(0, 24, L, 0, 150);
                f.Etiquette("Message *", 0, 62);
                var msg = f.Champ(0, 86, L, 120, 4000);
                f.Etiquette("Niveau", 0, 220);
                var niveaux = Api.LS(c, "niveaux"); if (niveaux.Count == 0) niveaux = new List<string> { "Info", "Important", "Urgent" };
                var niveau = f.Liste(0, 244, 258, niveaux);
                f.Etiquette("Affiché pendant", 278, 220);
                var duree = f.Liste(278, 244, 258, DureesLib); duree.SelectedIndex = 1;
                f.Etiquette("Destinataires", 0, 284);
                var types = new List<KeyValuePair<string, string>>();
                object tobj;
                if (c.TryGetValue("types", out tobj) && tobj is Dictionary<string, object>)
                    foreach (var kv in (Dictionary<string, object>)tobj) types.Add(new KeyValuePair<string, string>(kv.Key, Convert.ToString(kv.Value)));
                if (types.Count == 0) types.Add(new KeyValuePair<string, string>("tous", "Tout le monde"));
                var type = f.Liste(0, 308, 258, types.Select(t => t.Value));
                var lValeur = f.Etiquette("", 278, 284, 258);
                var valeur = f.Liste(278, 308, 258, new string[0]);
                var aide = f.Etiquette("", 0, 346, L, true);
                Func<string> code = () => type.SelectedIndex >= 0 ? types[type.SelectedIndex].Key : "tous";
                Action maj = () =>
                {
                    var k = code();
                    valeur.Items.Clear();
                    var liste = k == "activite" ? Api.LS(c, "activites") : k == "role" ? Api.LS(c, "roles") : k == "groupe" ? Api.LS(c, "groupes") : new List<string>();
                    foreach (var v in liste) valeur.Items.Add(v);
                    if (valeur.Items.Count > 0) valeur.SelectedIndex = 0;
                    valeur.Visible = k != "tous";
                    lValeur.Text = k == "activite" ? "Activité / service" : k == "role" ? "Rôle / fonction" : k == "groupe" ? "Groupe AD" : "";
                    aide.Text = k == "groupe" && liste.Count == 0 ? "Aucun groupe connu : ils apparaissent quand les postes équipés de l'application se connectent."
                              : (k == "activite" || k == "role") ? "Ciblage selon l'annuaire de la plateforme (fiche Personne de chaque agent)." : "Tous les postes connectés recevront le message.";
                };
                type.SelectedIndexChanged += (s, e) => maj();
                maj();
                Bouton envoyer = null;
                envoyer = f.AjouterBouton("Diffuser", StyleBouton.Principal, (s, e) =>
                {
                    if (titre.Text.Trim().Length == 0 || msg.Text.Trim().Length == 0) { UI.Info("Le titre et le message sont obligatoires.", MessageBoxIcon.Warning); return; }
                    var k = code();
                    if (k != "tous" && valeur.SelectedItem == null) { UI.Info("Choisissez les destinataires.", MessageBoxIcon.Warning); return; }
                    var resume = Convert.ToString(type.SelectedItem) + (k != "tous" ? " : " + valeur.SelectedItem : "");
                    if (!UI.Question("Diffuser ce message (" + niveau.SelectedItem + ") ?\r\nDestinataires : " + resume)) return;
                    envoyer.Enabled = false;
                    var d = Api.D("titre", titre.Text.Trim(), "message", msg.Text, "niveau", Convert.ToString(niveau.SelectedItem),
                        "cible_type", k, "cible_valeur", Convert.ToString(valeur.SelectedItem), "duree_minutes", DureesMin[Math.Max(0, duree.SelectedIndex)]);
                    UI.Async(f, () => Api.Appel("/api/agent/sup/diffuser", d), r =>
                    {
                        UI.Info("Message diffusé. Suivez les lectures dans « Messages diffusés ».");
                        f.Close();
                    }, ex => { UI.Info("Diffusion impossible :\r\n" + ex.Message, MessageBoxIcon.Error); envoyer.Enabled = true; });
                });
                f.CancelButton = f.AjouterBouton("Annuler", StyleBouton.Secondaire, (s, e) => f.Close());
                f.Shown += (s, e) => titre.Focus();
                return f;
            }));
        }

        public void MesDiffusions()
        {
            UI.Unique("diffusions", () =>
            {
                var f = new Ecran("Messages diffusés", "Vos messages et leurs lectures (mise à jour toutes les 15 secondes)", 900, 360, true);
                var lv = f.Tableau("Envoyé le", 135, "Titre", 240, "Niveau", 85, "Destinataires", 190, "État", 85, "Lus", 55, "En attente", 85);
                Action charger = () => UI.Async(f, () => Api.Appel("/api/agent/sup/diffusions"), r =>
                {
                    var sel = lv.SelectedItems.Count > 0 ? lv.SelectedItems[0].Tag : null;
                    lv.BeginUpdate(); lv.Items.Clear();
                    foreach (var d in Api.L(r, "diffusions"))
                    {
                        var it = new ListViewItem(new[] { Api.S(d, "date"), Api.S(d, "titre"), Api.S(d, "niveau"), Api.S(d, "cible"), Api.S(d, "etat"), Api.S(d, "lus"), Api.S(d, "en_attente") });
                        it.Tag = Api.N(d, "id");
                        if (Api.S(d, "etat") == "En cours") it.Font = Theme.PoliceGras; else it.ForeColor = Theme.Gris;
                        if (sel != null && sel.Equals(it.Tag)) it.Selected = true;
                        lv.Items.Add(it);
                    }
                    lv.EndUpdate();
                }, ex => { });
                f.AjouterBouton("Fermer", StyleBouton.Secondaire, (s, e) => f.Close());
                f.AjouterBouton("Nouveau message…", StyleBouton.Principal, (s, e) => Diffuser());
                f.AjouterBouton("Arrêter la diffusion", StyleBouton.Danger, (s, e) =>
                {
                    if (lv.SelectedItems.Count == 0) { UI.Info("Sélectionnez un message.", MessageBoxIcon.Warning); return; }
                    if (!UI.Question("Arrêter la diffusion de ce message ?")) return;
                    var id = lv.SelectedItems[0].Tag;
                    UI.Async(f, () => Api.Appel("/api/agent/sup/arreter", Api.D("id", id)), r => charger());
                });
                var auto = new System.Windows.Forms.Timer { Interval = 15000 };
                auto.Tick += (s, e) => charger();
                f.FormClosed += (s, e) => auto.Dispose();
                f.Shown += (s, e) => { charger(); auto.Start(); };
                return f;
            });
        }

        public void TicketsSite()
        {
            UI.Unique("tickets", () =>
            {
                var f = new Ecran("Tickets du site", "Double-cliquez sur un ticket pour voir le détail et ajouter un commentaire", 1000, 400, true);
                var lv = f.Tableau("N°", 105, "Objet", 230, "Statut", 85, "Priorité", 75, "Demandeur", 140, "Poste", 105, "Pris en charge par", 125, "Ouvert le", 85);
                var haut = new Panel { Dock = DockStyle.Top, Height = 44, BackColor = Color.White };
                var filtre = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, Location = new Point(0, 2), Width = 280, Font = Theme.Police, FlatStyle = FlatStyle.Flat };
                filtre.Items.AddRange(new object[] { "Tickets ouverts", "Ouverts + 30 derniers jours" }); filtre.SelectedIndex = 0;
                var compte = new Label { Location = new Point(296, 7), AutoSize = true, ForeColor = Theme.Gris, Font = Theme.PolicePetite };
                haut.Controls.AddRange(new Control[] { filtre, compte });
                f.Corps.Controls.Add(haut);
                Action charger = null;
                charger = () => UI.Async(f, () => Api.Appel("/api/agent/sup/tickets", Api.D("filtre", filtre.SelectedIndex == 1 ? "tous" : "ouverts")), r =>
                {
                    lv.BeginUpdate(); lv.Items.Clear();
                    foreach (var t in Api.L(r, "tickets"))
                    {
                        var it = new ListViewItem(new[] { Api.S(t, "numero"), Api.S(t, "titre"), Api.S(t, "statut"), Api.S(t, "priorite"), Api.S(t, "demandeur"), Api.S(t, "poste"), Api.S(t, "technicien"), Api.S(t, "created_at") });
                        it.Tag = Api.N(t, "id");
                        var p = Api.S(t, "priorite"); var st = Api.S(t, "statut");
                        if (st == "Résolu" || st == "Clos") it.ForeColor = Theme.Gris;
                        else if (p == "Critique" || p == "Haute") it.ForeColor = Theme.Rouge;
                        lv.Items.Add(it);
                    }
                    lv.EndUpdate();
                    compte.Text = lv.Items.Count + " ticket(s)";
                });
                filtre.SelectedIndexChanged += (s, e) => charger();
                lv.DoubleClick += (s, e) => { if (lv.SelectedItems.Count > 0) DetailTicket((long)lv.SelectedItems[0].Tag, charger); };
                f.AjouterBouton("Fermer", StyleBouton.Secondaire, (s, e) => f.Close());
                f.AjouterBouton("Nouveau ticket…", StyleBouton.Principal, (s, e) => Signaler(true));
                f.AjouterBouton("Actualiser", StyleBouton.Secondaire, (s, e) => charger());
                f.Shown += (s, e) => charger();
                return f;
            });
        }

        void DetailTicket(long idTicket, Action apres)
        {
            UI.Async(ui, () => Api.Appel("/api/agent/sup/ticket", Api.D("id", idTicket)), t =>
            {
                const int L = 636;
                var f = new Ecran(Api.S(t, "numero") + " – " + Api.S(t, "titre"), Api.S(t, "statut") + " · priorité " + Api.S(t, "priorite") + (Api.S(t, "technicien").Length > 0 ? " · pris en charge par " + Api.S(t, "technicien") : ""), 680, 450);
                var sb = new StringBuilder();
                sb.AppendLine("Demandeur : " + Api.S(t, "demandeur") + "      Poste : " + Api.S(t, "poste"));
                sb.AppendLine("Catégorie : " + Api.S(t, "categorie") + "      Ouvert le : " + Api.S(t, "created_at") + (Api.S(t, "resolu_le").Length > 0 ? "      Résolu le : " + Api.S(t, "resolu_le") : ""));
                sb.AppendLine().AppendLine("DESCRIPTION").AppendLine(Api.S(t, "description"));
                if (Api.S(t, "solution").Length > 0) sb.AppendLine().AppendLine("SOLUTION").AppendLine(Api.S(t, "solution"));
                sb.AppendLine().AppendLine("SUIVI");
                foreach (var s in Api.L(t, "suivis")) sb.AppendLine("• " + Api.S(s, "date") + " – " + Api.S(s, "auteur") + " : " + Api.S(s, "texte"));
                var corps = f.Placer(new TextBox { Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical, BackColor = Theme.Fond, BorderStyle = BorderStyle.FixedSingle, Size = new Size(L, 270), Font = Theme.Police }, 0, 0);
                corps.Text = sb.ToString().Replace("\r\n", "\n").Replace("\n", "\r\n");
                f.Etiquette("Ajouter un commentaire pour le service informatique", 0, 284);
                var com = f.Champ(0, 308, L, 90, 3000);
                Bouton env = null;
                env = f.AjouterBouton("Ajouter le commentaire", StyleBouton.Principal, (s, e) =>
                {
                    if (com.Text.Trim().Length == 0) { com.Focus(); return; }
                    env.Enabled = false;
                    UI.Async(f, () => Api.Appel("/api/agent/sup/commenter", Api.D("id", idTicket, "texte", com.Text.Trim())), r =>
                    {
                        UI.Info("Commentaire ajouté."); f.Close(); if (apres != null) apres();
                    }, ex => { UI.Info(ex.Message, MessageBoxIcon.Error); env.Enabled = true; });
                });
                f.CancelButton = f.AjouterBouton("Fermer", StyleBouton.Secondaire, (s, e) => f.Close());
                f.Show(); f.Activate();
            });
        }

        public void APropos()
        {
            UI.Unique("apropos", () =>
            {
                var f = new Ecran("ParcDesk Assistance", "Version " + Config.Version + " · © 2026 Dav Mawugbe", 560, 220);
                var lignes = new[]
                {
                    new[] { "Serveur", Config.Serveur },
                    new[] { "État", connecte ? "Connecté" + (organisation.Length > 0 ? " – " + organisation : "") : "Non connecté" + (derniereErreur.Length > 0 ? " – " + derniereErreur.Replace("\r\n", " – ") : "") },
                    new[] { "Poste", Poste.Nom + (Poste.Ip.Length > 0 ? " (" + Poste.Ip + ")" : "") },
                    new[] { "Session", Poste.Domaine + "\\" + Poste.Utilisateur + (Api.Jeton != null ? " · espace superviseur : " + Api.NomSup : "") },
                    new[] { "Configuration", Config.Fichier },
                    new[] { "Journal", Journal.Fichier },
                };
                int y = 0;
                var bulle = new ToolTip();
                foreach (var l in lignes)
                {
                    f.Etiquette(l[0], 0, y, 120);
                    var v = f.Placer(new Label { Text = l[1], Size = new Size(396, 20), AutoEllipsis = true, Font = Theme.Police, ForeColor = l[0] == "État" ? (connecte ? Theme.Vert : Theme.Rouge) : Theme.Texte }, 120, y);
                    bulle.SetToolTip(v, l[1]);
                    y += 30;
                }
                f.AjouterBouton("Fermer", StyleBouton.Secondaire, (s, e) => f.Close());
                f.AjouterBouton("Connexion au serveur…", StyleBouton.Secondaire, (s, e) =>
                {
                    using (var c = new FenetreConfiguration(false))
                    {
                        c.ShowDialog(f);
                        if (c.Termine) { f.Close(); minuterie.Interval = 500; premierContact = true; }
                    }
                });
                if (Installation.CopieInstallee)
                    f.AjouterBouton("Désinstaller", StyleBouton.Danger, (s, e) =>
                    {
                        if (!UI.Question("Désinstaller ParcDesk Assistance de ce poste pour votre session ?\r\nVous ne recevrez plus les messages du service informatique.")) return;
                        Installation.Desinstaller();
                        ExitThread();
                    });
                return f;
            });
        }

        protected override void ExitThreadCore()
        {
            icone.Visible = false;
            icone.Dispose();
            base.ExitThreadCore();
        }
    }

    // ================================================================ Écran d'accueil
    class FenetreAccueil : Ecran
    {
        public static FenetreAccueil Ouverte;
        readonly AppContext app;
        readonly FlowLayoutPanel tuilesSup;
        readonly Label titreSup, etat;
        readonly Panel pastille;

        public FenetreAccueil(AppContext app)
            : base("Bonjour " + Poste.Utilisateur, app.Organisation.Length > 0 ? app.Organisation + " · service informatique" : "Service informatique", 600, 400)
        {
            this.app = app;
            Ouverte = this;
            FormClosed += (s, e) => Ouverte = null;
            Corps.BackColor = Theme.Fond;
            const int L = 271;
            Placer(new Label { Text = "ASSISTANCE", Font = Theme.PoliceRubrique, ForeColor = Theme.Gris, AutoSize = true }, 0, 0);
            var tuilesAgent = Placer(new FlowLayoutPanel { Size = new Size(570, 90), WrapContents = true, BackColor = Theme.Fond }, 0, 22);
            var a1 = new Tuile("\uE7BA", "Signaler un problème", "PC, téléphonie, réseau, logiciel…", L);
            var a2 = new Tuile("\uE8FD", "Mes demandes", "Suivre l'avancement de vos tickets", L);
            a1.Click += (s, e) => app.Signaler(false);
            a2.Click += (s, e) => app.MesDemandes();
            tuilesAgent.Controls.AddRange(new Control[] { a1, a2 });

            titreSup = Placer(new Label { Text = "ESPACE SUPERVISEUR", Font = Theme.PoliceRubrique, ForeColor = Theme.Gris, AutoSize = true }, 0, 118);
            tuilesSup = Placer(new FlowLayoutPanel { Size = new Size(570, 180), WrapContents = true, BackColor = Theme.Fond }, 0, 140);
            var s1 = new Tuile("\uE789", "Diffuser un message", "Affiché sur l'écran des agents", L);
            var s2 = new Tuile("\uE8BD", "Messages diffusés", "Qui a lu, qui n'a pas encore lu", L);
            var s3 = new Tuile("\uE9D5", "Tickets du site", "Voir et commenter les tickets", L);
            var s4 = new Tuile("\uE710", "Ticket pour un agent", "Signaler pour le compte d'un agent", L);
            s1.Click += (s, e) => app.Sup(app.Diffuser);
            s2.Click += (s, e) => app.Sup(app.MesDiffusions);
            s3.Click += (s, e) => app.Sup(app.TicketsSite);
            s4.Click += (s, e) => app.Sup(() => app.Signaler(true));
            tuilesSup.Controls.AddRange(new Control[] { s1, s2, s3, s4 });

            pastille = Placer(new Panel { Size = new Size(10, 10), BackColor = Theme.Fond }, 0, 0);
            pastille.Paint += (s, e) => { e.Graphics.SmoothingMode = SmoothingMode.AntiAlias; using (var b = new SolidBrush(app.Connecte ? Theme.Vert : Theme.Rouge)) e.Graphics.FillEllipse(b, 0, 0, 9, 9); };
            etat = Placer(new Label { Size = new Size(540, 20), Font = Theme.PolicePetite, ForeColor = Theme.Gris, AutoEllipsis = true }, 16, 0);

            AjouterBouton("Fermer", StyleBouton.Secondaire, (s, e) => Close());
            AjouterBouton("À propos", StyleBouton.Lien, (s, e) => app.APropos());
            Rafraichir();
        }

        public void Rafraichir()
        {
            if (IsDisposed) return;
            bool sup = app.EspaceSupVisible;
            titreSup.Visible = tuilesSup.Visible = sup;
            titreSup.Text = Api.Jeton != null ? "ESPACE SUPERVISEUR · " + Api.NomSup.ToUpperInvariant() : "ESPACE SUPERVISEUR";
            int yEtat = Corps.Padding.Top + (sup ? 322 : 122);
            pastille.Top = yEtat + 5; etat.Top = yEtat;
            etat.Text = app.Connecte ? "Connecté au serveur " + Config.Serveur : "Serveur non joignable (" + Config.Serveur + ") – nouvel essai automatique";
            pastille.Invalidate();
            ClientSize = new Size(ClientSize.Width, 72 + Corps.Padding.Top + (sup ? 350 : 150) + 65);
            if (app.Organisation.Length > 0) SousTitre.Text = app.Organisation + " · service informatique";
        }
    }

    // ================================================================ Point d'entrée
    static class Program
    {
        [System.Runtime.InteropServices.DllImport("kernel32.dll")]
        static extern bool AttachConsole(int pid);

        [STAThread]
        static int Main(string[] args)
        {
            string cheminConfig = null;
            bool test = false, inventaire = false, signaler = false, forcerInstall = false, desinstaller = false;
            for (int i = 0; i < args.Length; i++)
            {
                var a = args[i].ToLowerInvariant();
                if (a == "--config" && i + 1 < args.Length) cheminConfig = args[++i];
                else if (a == "--test") test = true;
                else if (a == "--inventaire") inventaire = true;
                else if (a == "--signaler") signaler = true;
                else if (a == "--installer") forcerInstall = true;
                else if (a == "--desinstaller") desinstaller = true;
            }
            bool configOk = Config.Charger(cheminConfig);
            Poste.Detecter();

            if (test) return ModeTest(configOk);
            if (inventaire) return ModeInventaire(configOk);

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.ThreadException += (s, e) => { Journal.Ecrire("Erreur : " + e.Exception); UI.Info("Erreur inattendue : " + e.Exception.Message + "\r\n\r\nDétails : " + Journal.Fichier, MessageBoxIcon.Error); };
            AppDomain.CurrentDomain.UnhandledException += (s, e) => Journal.Ecrire("Erreur fatale : " + e.ExceptionObject);
            Theme.Initialiser();
            Journal.Ecrire("Démarrage " + Config.Version + " depuis " + Application.ExecutablePath + " (configuration : " + (configOk ? Config.Fichier : "aucune") + ")");

            if (desinstaller)
            {
                if (UI.Question("Désinstaller ParcDesk Assistance de ce poste pour votre session ?")) Installation.Desinstaller();
                return 0;
            }

            // Raccourci « Signaler un problème » : formulaire seul, sans icône
            if (signaler)
            {
                if (!configOk) { UI.Info("ParcDesk Assistance n'est pas configuré sur ce poste.", MessageBoxIcon.Error); return 2; }
                var cats = new List<string>();
                try { cats = Api.LS(Api.Interroger(Config.Serveur, Config.Cle), "categories"); } catch { }
                Application.Run(Formulaires.Signaler(false, cats));
                return 0;
            }

            // Copie téléchargée (ni installée, ni sur un partage réseau) : assistant d'installation
            bool ouvrirAccueil = false;
            if (forcerInstall || (!Installation.CopieInstallee && !Installation.SurReseau && cheminConfig == null))
            {
                using (var f = new FenetreConfiguration(true))
                {
                    Application.Run(f);
                    if (!f.Termine) return 1;
                    if (!f.LancerSansInstaller)
                    {
                        Process.Start(new ProcessStartInfo(Installation.ExeInstalle, "--bienvenue") { WorkingDirectory = Installation.Dossier, UseShellExecute = false });
                        return 0;
                    }
                    configOk = true; ouvrirAccueil = true;
                }
            }
            if (args.Any(a => a.ToLowerInvariant() == "--bienvenue")) ouvrirAccueil = true;

            bool nouveau;
            using (var mutex = new Mutex(true, "Local\\ParcDesk-Assistance", out nouveau))
            {
                if (!nouveau) return 0;
                if (!configOk)
                {
                    if (Installation.SurReseau)
                    {
                        Journal.Ecrire("Configuration absente à côté de " + Application.ExecutablePath);
                        UI.Info("Fichier " + Config.NomFichier + " introuvable à côté de l'application (" + Config.DossierExe + ").\r\nPrévenez le service informatique.", MessageBoxIcon.Error);
                        return 2;
                    }
                    using (var f = new FenetreConfiguration(false))
                    {
                        Application.Run(f);
                        if (!f.Termine) return 1;
                    }
                    ouvrirAccueil = true;
                }
                var ctx = new AppContext();
                if (ouvrirAccueil) ctx.Accueil();
                Application.Run(ctx);
                GC.KeepAlive(mutex);
            }
            return 0;
        }

        static int ModeInventaire(bool configOk)
        {
            try { AttachConsole(-1); } catch { }
            try { Console.OutputEncoding = Encoding.UTF8; } catch { }
            Console.WriteLine();
            var m = Inventaire.Collecter();
            Console.WriteLine("Inventaire de " + Poste.Nom + " :");
            foreach (var k in new[] { "fabricant", "modele", "serie", "processeur", "ram", "stockage", "systeme", "mac" }) Console.WriteLine("  " + k.PadRight(11) + ": " + Api.S(m, k));
            Console.WriteLine("  format     : " + string.Join(",", (List<int>)m["chassis"]) + (Api.B(m, "virtuel") ? " (machine virtuelle)" : ""));
            foreach (var e in (List<Dictionary<string, object>>)m["ecrans"]) Console.WriteLine("  écran      : " + Api.S(e, "fabricant") + " " + Api.S(e, "modele") + " n° " + Api.S(e, "serie"));
            if (!configOk) { Console.WriteLine("Non envoyé : configuration absente."); return 2; }
            try
            {
                var r = Api.Appel("/api/agent/inventaire", Api.D("materiel", m));
                var p = r.ContainsKey("poste") ? r["poste"] as Dictionary<string, object> : null;
                Console.WriteLine("Envoyé : poste " + Api.S(p, "code") + " (" + (Api.B(p, "nouveau") ? "nouveau, à valider" : Api.S(p, "statut")) + "), " + Api.N(r, "nouveaux") + " nouvel(s) équipement(s).");
                return 0;
            }
            catch (Exception ex) { Console.WriteLine("ERREUR : " + ex.Message.Replace("\r\n", " – ")); return 1; }
        }

        static int ModeTest(bool configOk)
        {
            try { AttachConsole(-1); } catch { }
            try { Console.OutputEncoding = Encoding.UTF8; } catch { }
            Console.WriteLine();
            Console.WriteLine("ParcDesk Assistance " + Config.Version);
            Console.WriteLine("Configuration : " + (Config.Fichier.Length > 0 ? Config.Fichier : "introuvable"));
            Console.WriteLine("Serveur       : " + Config.Serveur);
            Console.WriteLine("Poste         : " + Poste.Nom + "  session " + Poste.Domaine + "\\" + Poste.Utilisateur + "  IP " + Poste.Ip);
            if (!configOk) { Console.WriteLine("ERREUR : configuration absente ou incomplète (lignes serveur= et cle= attendues)"); return 2; }
            try
            {
                var r = Api.Interroger(Config.Serveur, Config.Cle);
                Console.WriteLine("Connexion OK  : " + Api.S(r, "organisation") + " – messages en attente : " + Api.L(r, "messages").Count + " – espace superviseur : " + (Api.B(r, "espace_superviseur") ? "oui" : "non"));
                foreach (var m in Api.L(r, "messages")) Console.WriteLine("  [" + Api.S(m, "niveau") + "] " + Api.S(m, "titre"));
                return 0;
            }
            catch (Exception ex) { Console.WriteLine("ERREUR : " + ex.Message.Replace("\r\n", " – ")); return 1; }
        }
    }
}
