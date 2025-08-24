// Inicializar Supabase
const supabaseUrl = "https://gimwlrxdfakqtqsvxmxv.supabase.co";
const supabaseKey = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdpbXdscnhkZmFrcXRxc3Z4bXh2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NTU5NzE3MzksImV4cCI6MjA3MTU0NzczOX0.J4XGNI9Iy_TEQTWShsMmgMerIWgmizMIL2dB-B1fDoc";
const supabaseClient = Supabase.createClient(supabaseUrl, supabaseKey);

// Referencias DOM
const form = document.getElementById("formLoginAdm");
const msgEl = document.getElementById("msg");

// Evento submit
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
    // Traer admin por usuario y clave (texto plano)
    const { data, error } = await supabaseClient
      .from("administradores")
      .select("*")
      .eq("usuario", usuario)
      .eq("clave", clave)
      .maybeSingle();

    if (error) {
      console.error(error);
      msgEl.textContent = "❌ Error al consultar usuario";
      return;
    }

    if (!data) {
      msgEl.textContent = "❌ Usuario o clave incorrectos";
      return;
    }

    // Login exitoso
    localStorage.setItem("admin", JSON.stringify(data));
    window.location.href = "dashboard-adm.html";

  } catch (err) {
    console.error(err);
    msgEl.textContent = "❌ Error al iniciar sesión";
  }
});
