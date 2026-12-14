-- Birinchi administrator (vaqtinchalik parol xeshi; birinchi kirishda almashtirish majburiy)
INSERT OR IGNORE INTO users (login, password_hash, role, first_name, last_name, is_active, must_change_password) VALUES ('abbosrasulov01','pbkdf2$sha256$100000$ootwVHpmaK03YhhrJLWItw==$d9/oT9cpv/upHXj/QloFROBszPPXhsvBSG+UKWmVhFk=','ADMIN','Abbos','Rasulov',1,1);
