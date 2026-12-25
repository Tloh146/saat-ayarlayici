# Saat Ayarlayıcı

Otomatik saatleri saniye hassasiyetinde ayarlamak için hazırlanmış, çevrimdışı çalışan **Android PWA** kronometre.

## Özellikler
- **Akıcı 60 fps kadran** (otomatik veya kademeli quartz görünümü)
- **Hedef zaman seçimi**: `:00` (saniye 12'de), `:00 / :30` (12 veya 6'da), `15 sn`
- **Sesli sinyal** (son 5 saniyede kısa bip, tam hedef anında uzun bip)
- **Titreşim desteği** (Android Chrome)
- **Ekranı Açık Tut (`Wake Lock`)**
- **Tepki / ses gecikmesi ofseti** (`-500 ms` ile `+500 ms` arası)
- **Koyu / açık tema** ve %100 çevrimdışı çalışma (Service Worker)

## Android'de Ana Ekrana Ekleme
1. GitHub Pages linkini telefonunuzda **Chrome** ile açın:
   `https://tloh146.github.io/saat-ayarlayici/`
2. Sağ üst menüden (`⋮`) **"Ana ekrana ekle"** (veya **"Uygulamayı yükle"**) seçeneğine dokunun.
3. Uygulama simgesi ana ekranınıza gelir ve internetsiz de çalışır.
