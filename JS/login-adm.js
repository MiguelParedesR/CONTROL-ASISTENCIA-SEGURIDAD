// Inicializar Supabase v2
const supabaseUrl = "https://gimwlrxdfakqtqsvxmxv.supabase.co";
const supabaseKey = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdpbXdscnhkZmFrcXRxc3Z4bXh2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NTU5NzE3MzksImV4cCI6MjA3MTU0NzczOX0.J4XGNI9Iy_TEQTWShsMmgMerIWgmizMIL2dB-B1fDoc";
const supabase = supabaseJs.createClient(supabaseUrl, supabaseKey);

const form = document.getElementById("formLoginAdm");
const msgEl = document.getElementById("msg");

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  msgEl.textContent = "";

  const usuario = document.getElementById("usuario").value.trim();
  const clave = document.getElementById("clave").value;

  if (!usuario || !clave) {
    msgEl.textContent = "❌ Complete usuario y clave";
    return;
  }

  try {
    // Buscar el admin por usuario
    const { data, error } = await supabase
      .from("administradores")
      .select("*")
      .eq("usuario", usuario)
      .maybeSingle(); // evita error si no hay resultados

    if (error) {
      console.error(error);
      msgEl.textContent = "❌ Error al consultar usuario";
      return;
    }

    if (!data || data.clave !== clave) {
      msgEl.textContent = "❌ Usuario o clave incorrectos";
      return;
    }

    // Login correcto
    localStorage.setItem("admin", JSON.stringify(data));
    window.location.href = "dashboard-adm.html";

  } catch (err) {
    console.error("Error login:", err);
    msgEl.textContent = "❌ Error al iniciar sesión";
  }
});
