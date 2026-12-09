
import { supabase } from "./supabase.js";

// DOM elements
const loginSection = document.getElementById("loginSection");
const dashboardSection = document.getElementById("dashboardSection");

const loginForm = document.getElementById("loginForm");
const emailInput = document.getElementById("email");
const passwordInput = document.getElementById("password");
const loginButton = document.getElementById("loginButton");

const logoutButton = document.getElementById("logoutButton");
const adminEmail = document.getElementById("adminEmail");

const loginMessage = document.getElementById("loginMessage");
const dashboardMessage = document.getElementById("dashboardMessage");

// Show login screen
function showLogin(message = "") {
    loginSection.hidden = false;
    dashboardSection.hidden = true;

    loginMessage.textContent = message;
    dashboardMessage.textContent = "";
}

// Show admin dashboard
function showDashboard(email) {
    loginSection.hidden = true;
    dashboardSection.hidden = false;

    adminEmail.textContent = email;
    dashboardMessage.textContent = "";
}

// Verify admin permissions
async function verifyAdmin(user) {
    const { data, error } = await supabase
        .from("profiles")
        .select("role")
        .eq("id", user.id)
        .maybeSingle();

    if (error) {
        console.error("Profile verification failed:", error);
        throw new Error("Unable to verify admin permissions.");
    }

    if (!data || data.role !== "admin") {
        await supabase.auth.signOut();
        throw new Error("Access denied. Admin privileges required.");
    }

    showDashboard(user.email);
}

// Handle login
loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    loginButton.disabled = true;
    loginButton.textContent = "Signing in...";
    loginMessage.textContent = "";

    const email = emailInput.value.trim();
    const password = passwordInput.value;

    try {
        const { data, error } = await supabase.auth.signInWithPassword({
            email,
            password
        });

        if (error) {
            throw error;
        }

        await verifyAdmin(data.user);

    } catch (error) {
        console.error("Login failed:", error);
        showLogin(error.message || "Something went wrong.");
    } finally {
        loginButton.disabled = false;
        loginButton.textContent = "Sign in";
    }
});

// Handle logout
logoutButton.addEventListener("click", async () => {
    logoutButton.disabled = true;

    const { error } = await supabase.auth.signOut();

    logoutButton.disabled = false;

    if (error) {
        console.error("Logout failed:", error);
        dashboardMessage.textContent = "Unable to sign out.";
        return;
    }

    loginForm.reset();
    showLogin("You have signed out.");
});

// Check existing session
async function initializeAdminPage() {
    showLogin();

    const { data, error } = await supabase.auth.getSession();

    if (error) {
        console.error("Session check failed:", error);
        return;
    }

    if (!data.session) {
        return;
    }

    try {
        await verifyAdmin(data.session.user);
    } catch (error) {
        console.error("Admin verification failed:", error);
        showLogin(error.message);
    }
}

initializeAdminPage();
